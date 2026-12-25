import test from "node:test";
import assert from "node:assert/strict";

import {
  getConversationUnreadCount,
  getTotalUnreadCount,
  getMaxIncomingRecipientSeq,
  shouldReusePendingSend,
  shouldReusePendingSendIdentity,
  buildMessageSendIdentity,
  getAttachmentContentFingerprint,
  applyChatMessageSendTransaction,
  createReadOperationCoordinator,
  countLegacyUnreadMessages,
  countLegacyUnreadFromQueryResults,
  LEGACY_REFRESH_PAGE_SIZE,
} from "./messageUnread.js";

const ts = (millis) => ({
  toMillis: () => millis,
});

const makeMessage = (id, overrides = {}) => ({
  id,
  senderId: "a",
  createdAt: ts(1000),
  readBy: [],
  status: "sent",
  ...overrides,
});

function paginateMessages(messages, pageSize = LEGACY_REFRESH_PAGE_SIZE) {
  const pages = [];

  for (let index = 0; index < messages.length; index += pageSize) {
    pages.push(messages.slice(index, index + pageSize));
  }

  // Firestore needs one final empty page when the total is an exact multiple.
  if (
    messages.length === 0 ||
    messages.length % pageSize === 0
  ) {
    pages.push([]);
  }

  return pages;
}

function simulateLegacyRefresh(messages, options) {
  let unreadCount = 0;
  let documentsRead = 0;
  let pagesRead = 0;

  for (const page of paginateMessages(messages)) {
    pagesRead += 1;

    const result = countLegacyUnreadFromQueryResults(
      page,
      "b",
      options
    );

    if (!result.complete) {
      return result;
    }

    unreadCount += result.unreadCount;
    documentsRead += result.documentsRead;
  }

  return {
    complete: true,
    unreadCount,
    documentsRead,
    pagesRead,
  };
}

test("calculates unread count from legacy and sequence fields", () => {
  const chat = {
    incomingSeq: { b: 5 },
    readSeq: { b: 2 },
    legacyUnreadCount: { b: 1 },
  };

  assert.equal(getConversationUnreadCount(chat, "b"), 4);
});

test("never returns a negative unread count", () => {
  const chat = {
    incomingSeq: { b: 2 },
    readSeq: { b: 5 },
    legacyUnreadCount: { b: 0 },
  };

  assert.equal(getConversationUnreadCount(chat, "b"), 0);
});

test("ignores missing fields", () => {
  assert.equal(getConversationUnreadCount({}, "b"), 0);
  assert.equal(getConversationUnreadCount(null, "b"), 0);
});

test("totals each recipient's unread count across conversations", () => {
  const chats = [
    {
      incomingSeq: { alice: 4, bob: 3 },
      readSeq: { alice: 4, bob: 1 },
      legacyUnreadCount: { alice: 0, bob: 0 },
    },
    {
      incomingSeq: { alice: 2, bob: 5 },
      readSeq: { alice: 2, bob: 5 },
      legacyUnreadCount: { alice: 0, bob: 2 },
    },
  ];

  assert.equal(getTotalUnreadCount(chats, "bob"), 4);
  assert.equal(getTotalUnreadCount(chats, "alice"), 0);
  assert.equal(getTotalUnreadCount(chats, null), 0);
  assert.equal(getTotalUnreadCount(null, "bob"), 0);
});

test("counts legacy messages after the boundary using readBy and status", () => {
  const messages = [
    makeMessage("after-1", { createdAt: ts(1001) }),
    makeMessage("after-2", { createdAt: ts(1002) }),
    makeMessage("read-by", {
      createdAt: ts(1003),
      readBy: ["b"],
    }),
    makeMessage("status-read", {
      createdAt: ts(1004),
      status: "read",
    }),
  ];

  assert.equal(
    countLegacyUnreadMessages(messages, "b", {
      boundaryAt: ts(1000),
      boundaryIds: [],
    }),
    2
  );
});

test("excludes only boundary IDs at the shared boundary timestamp", () => {
  const messages = [
    makeMessage("boundary-id", { createdAt: ts(1000) }),
    makeMessage("same-time-new", { createdAt: ts(1000) }),
    makeMessage("new-format", {
      createdAt: ts(1000),
      recipientSeq: 7,
    }),
  ];

  assert.equal(
    countLegacyUnreadMessages(messages, "b", {
      boundaryAt: ts(1000),
      boundaryIds: ["boundary-id"],
    }),
    1
  );
});

test("excludes new-format messages from legacy counting", () => {
  const messages = [
    makeMessage("legacy", { createdAt: ts(1001) }),
    makeMessage("new-format", {
      createdAt: ts(1002),
      recipientSeq: 2,
    }),
  ];

  assert.equal(
    countLegacyUnreadMessages(messages, "b", {
      boundaryAt: ts(1000),
      boundaryIds: [],
    }),
    1
  );
});

test("does not treat a failed read result as a complete count", () => {
  const result = countLegacyUnreadFromQueryResults(
    null,
    "b",
    {
      boundaryAt: ts(1000),
      boundaryIds: [],
    }
  );

  assert.equal(result.complete, false);
  assert.equal(result.unreadCount, null);
  assert.equal(result.documentsRead, 0);
});

test("counts 1,001 messages after the boundary with pagination", () => {
  const messages = Array.from(
    { length: 1001 },
    (_, index) =>
      makeMessage(`after-${index}`, {
        createdAt: ts(10001 + index),
      })
  );

  const result = simulateLegacyRefresh(messages, {
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 1001);
  assert.equal(result.documentsRead, 1001);
  assert.equal(result.pagesRead, 3);
});

test("counts 2,000 messages after the boundary with pagination", () => {
  const messages = Array.from(
    { length: 2000 },
    (_, index) =>
      makeMessage(`after-${index}`, {
        createdAt: ts(10001 + index),
      })
  );

  const result = simulateLegacyRefresh(messages, {
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 2000);
  assert.equal(result.documentsRead, 2000);
  assert.equal(result.pagesRead, 5);
});

test("counts 10,000 messages after the boundary with pagination", () => {
  const messages = Array.from(
    { length: 10000 },
    (_, index) =>
      makeMessage(`after-${index}`, {
        createdAt: ts(10001 + index),
      })
  );

  const result = simulateLegacyRefresh(messages, {
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 10000);
  assert.equal(result.documentsRead, 10000);
  assert.equal(result.pagesRead, 21);
});

test("historical messages before the boundary are not read by the bounded query", () => {
  for (const historySize of [100, 1000, 10000]) {
    const historical = Array.from(
      { length: historySize },
      (_, index) =>
        makeMessage(`history-${index}`, {
          createdAt: ts(index),
        })
    );

    const queryMatches = historical.filter(
      (message) =>
        message.createdAt.toMillis() >= 10000
    );

    const result = simulateLegacyRefresh(queryMatches, {
      boundaryAt: ts(10000),
      boundaryIds: [],
    });

    assert.equal(result.complete, true);
    assert.equal(result.unreadCount, 0);
    assert.equal(result.documentsRead, 0);
  }
});
test("getMaxIncomingRecipientSeq uses the maximum recipient sequence", () => {
  const messages = [
    makeMessage("m1", { senderId: "b", recipientSeq: 3 }),
    makeMessage("m2", { senderId: "b", recipientSeq: 1 }),
    makeMessage("m3", { senderId: "a", recipientSeq: 9 }),
    makeMessage("m4", { senderId: "b" }),
  ];

  assert.equal(getMaxIncomingRecipientSeq(messages, "a"), 3);
});

test("getMaxIncomingRecipientSeq handles messages sharing a timestamp", () => {
  const sharedTime = ts(1000);
  const messages = [
    makeMessage("older", {
      senderId: "b",
      createdAt: sharedTime,
      recipientSeq: 2,
    }),
    makeMessage("newer-seq", {
      senderId: "b",
      createdAt: sharedTime,
      recipientSeq: 5,
    }),
    makeMessage("max", {
      senderId: "b",
      createdAt: sharedTime,
      recipientSeq: 7,
    }),
  ];

  assert.equal(getMaxIncomingRecipientSeq(messages, "a"), 7);
});

test("getMaxIncomingRecipientSeq returns 0 when there are no incoming messages", () => {
  const messages = [
    makeMessage("own", { senderId: "a", recipientSeq: 4 }),
    makeMessage("no-seq", { senderId: "b" }),
  ];

  assert.equal(getMaxIncomingRecipientSeq(messages, "a"), 0);
});

test("shouldReusePendingSend reuses an ambiguous retry identity", () => {
  const messageRef = { id: "pending-message" };
  const pending = {
    chatId: "chat-1",
    text: "hello",
    messageRef,
  };

  assert.equal(
    shouldReusePendingSend(pending, "chat-1", "hello"),
    true
  );
});

test("shouldReusePendingSend does not reuse a different logical send", () => {
  const pending = {
    chatId: "chat-1",
    text: "hello",
    messageRef: { id: "pending-message" },
  };

  assert.equal(
    shouldReusePendingSend(pending, "chat-1", "different"),
    false
  );
  assert.equal(
    shouldReusePendingSend(pending, "chat-2", "hello"),
    false
  );
  assert.equal(
    shouldReusePendingSend(null, "chat-1", "hello"),
    false
  );
});

function createDeferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

test("read coordinator isolates a read in flight when conversations switch", async () => {
  const coordinator = createReadOperationCoordinator();
  const firstRead = createDeferred();
  const calls = [];

  const firstPromise = coordinator.requestRead({
    chatId: "chat-a",
    messages: [makeMessage("a-1", { senderId: "b", recipientSeq: 2 })],
    userId: "a",
    performRead: (chatId, messages, boundary) => {
      calls.push({ chatId, boundary });
      return firstRead.promise;
    },
  });

  assert.equal(coordinator.getState("chat-a").inFlight, true);

  // Switching conversations cancels the old scope without locking it.
  coordinator.cancelConversation("chat-a");
  assert.equal(coordinator.getState("chat-a").inFlight, false);

  await coordinator.requestRead({
    chatId: "chat-b",
    messages: [makeMessage("b-1", { senderId: "b", recipientSeq: 4 })],
    userId: "a",
    performRead: async (chatId, messages, boundary) => {
      calls.push({ chatId, boundary });
    },
  });

  assert.deepEqual(calls, [
    { chatId: "chat-a", boundary: 2 },
    { chatId: "chat-b", boundary: 4 },
  ]);
  assert.equal(coordinator.getState("chat-b").lastBoundary, 4);

  // The stale chat-a callback must not change chat-b state.
  firstRead.resolve();
  await firstPromise;

  assert.equal(coordinator.getState("chat-b").lastBoundary, 4);
  assert.equal(coordinator.getState("chat-b").inFlight, false);
  assert.equal(coordinator.getState("chat-a").lastBoundary, 0);
});

test("read coordinator preserves a pending read boundary while another conversation is in flight", async () => {
  const coordinator = createReadOperationCoordinator();
  const firstRead = createDeferred();
  const secondRead = createDeferred();
  const calls = [];

  const firstPromise = coordinator.requestRead({
    chatId: "chat-a",
    messages: [makeMessage("a-1", { senderId: "b", recipientSeq: 2 })],
    userId: "a",
    performRead: () => firstRead.promise,
  });

  const secondPromise = coordinator.requestRead({
    chatId: "chat-b",
    messages: [makeMessage("b-1", { senderId: "b", recipientSeq: 3 })],
    userId: "a",
    performRead: (chatId, messages, boundary) => {
      calls.push({ chatId, boundary });
      return secondRead.promise;
    },
  });

  // A pending read for the same second conversation keeps its newer boundary.
  coordinator.requestRead({
    chatId: "chat-b",
    messages: [
      makeMessage("b-1", { senderId: "b", recipientSeq: 3 }),
      makeMessage("b-2", { senderId: "b", recipientSeq: 7 }),
    ],
    userId: "a",
    performRead: async (chatId, messages, boundary) => {
      calls.push({ chatId, boundary });
    },
  });

  assert.equal(coordinator.getState("chat-b").pending.boundary, 7);

  firstRead.resolve();
  await firstPromise;

  // Finishing chat-a must not consume chat-b's pending read.
  assert.equal(coordinator.getState("chat-b").inFlight, true);
  assert.equal(coordinator.getState("chat-b").pending.boundary, 7);

  secondRead.resolve();
  await secondPromise;

  assert.deepEqual(calls, [
    { chatId: "chat-b", boundary: 3 },
    { chatId: "chat-b", boundary: 7 },
  ]);
  assert.equal(coordinator.getState("chat-b").lastBoundary, 7);
});

test("read coordinator retries a successful read after a failed transaction", async () => {
  const coordinator = createReadOperationCoordinator();
  const messages = [makeMessage("m-1", { senderId: "b", recipientSeq: 3 })];
  let attempts = 0;

  const performRead = async () => {
    attempts += 1;

    if (attempts === 1) {
      throw new Error("transaction failed");
    }
  };

  await coordinator.requestRead({
    chatId: "chat-a",
    messages,
    userId: "a",
    performRead,
  });

  let state = coordinator.getState("chat-a");
  assert.equal(state.inFlight, false);
  assert.equal(state.done, false);
  assert.equal(state.lastBoundary, 0);

  await coordinator.requestRead({
    chatId: "chat-a",
    messages,
    userId: "a",
    performRead,
  });

  state = coordinator.getState("chat-a");
  assert.equal(attempts, 2);
  assert.equal(state.inFlight, false);
  assert.equal(state.done, true);
  assert.equal(state.lastBoundary, 3);

  // A completed read with the same boundary is not sent again.
  await coordinator.requestRead({
    chatId: "chat-a",
    messages,
    userId: "a",
    performRead,
  });
  assert.equal(attempts, 2);
});

test("read coordinator marks new incoming messages read while the conversation stays open", async () => {
  const coordinator = createReadOperationCoordinator();
  const firstRead = createDeferred();
  const calls = [];
  const initialMessages = [
    makeMessage("m-1", { senderId: "b", recipientSeq: 2 }),
  ];

  const firstPromise = coordinator.requestRead({
    chatId: "chat-a",
    messages: initialMessages,
    userId: "a",
    performRead: (chatId, messages, boundary) => {
      calls.push(boundary);
      return firstRead.promise;
    },
  });

  const newerMessages = [
    ...initialMessages,
    makeMessage("m-2", { senderId: "b", recipientSeq: 5 }),
  ];

  coordinator.requestRead({
    chatId: "chat-a",
    messages: newerMessages,
    userId: "a",
    performRead: async (chatId, messages, boundary) => {
      calls.push(boundary);
    },
  });

  firstRead.resolve();
  await firstPromise;

  assert.deepEqual(calls, [2, 5]);
  assert.equal(coordinator.getState("chat-a").lastBoundary, 5);

  await coordinator.requestRead({
    chatId: "chat-a",
    messages: [
      ...newerMessages,
      makeMessage("m-3", { senderId: "b", recipientSeq: 8 }),
    ],
    userId: "a",
    performRead: async (chatId, messages, boundary) => {
      calls.push(boundary);
    },
  });

  assert.deepEqual(calls, [2, 5, 8]);
  assert.equal(coordinator.getState("chat-a").lastBoundary, 8);
});

test("older asynchronous read completion does not overwrite newer read state", async () => {
  const coordinator = createReadOperationCoordinator();
  const oldRead = createDeferred();

  const oldPromise = coordinator.requestRead({
    chatId: "chat-a",
    messages: [makeMessage("m-1", { senderId: "b", recipientSeq: 2 })],
    userId: "a",
    performRead: () => oldRead.promise,
  });

  coordinator.cancelConversation("chat-a");

  await coordinator.requestRead({
    chatId: "chat-a",
    messages: [makeMessage("m-2", { senderId: "b", recipientSeq: 6 })],
    userId: "a",
    performRead: async () => {},
  });

  assert.equal(coordinator.getState("chat-a").lastBoundary, 6);

  oldRead.resolve();
  await oldPromise;

  const state = coordinator.getState("chat-a");
  assert.equal(state.lastBoundary, 6);
  assert.equal(state.done, true);
  assert.equal(state.inFlight, false);
});

function createFakeFirestoreTransaction() {
  const chats = new Map();
  const messages = new Map();

  const getSnapshot = (store, ref) => {
    const value = store.get(ref.id);

    return {
      exists: () => value !== undefined,
      data: () => (value ? { ...value } : undefined),
    };
  };

  const transaction = {
    async get(ref) {
      return getSnapshot(
        ref.type === "chat" ? chats : messages,
        ref
      );
    },
    set(ref, data) {
      messages.set(ref.id, { ...data });
    },
    update(ref, updates) {
      chats.set(ref.id, {
        ...(chats.get(ref.id) || {}),
        ...updates,
      });
    },
  };

  return { chats, messages, transaction };
}

test("pending send identity reuses only the same logical message or attachment", () => {
  const messageRef = { id: "pending-message" };
  const cases = [
    { messageType: "text", text: "hello" },
    {
      messageType: "image",
      fileName: "photo.png",
      fileType: "image/png",
      fileSize: 1200,
      lastModified: 111,
      contentFingerprint: "content-photo",
    },
    {
      messageType: "video",
      fileName: "clip.mp4",
      fileType: "video/mp4",
      fileSize: 6400,
      lastModified: 222,
      contentFingerprint: "content-clip",
    },
    {
      messageType: "file",
      fileName: "report.pdf",
      fileType: "application/pdf",
      fileSize: 3400,
      lastModified: 333,
      contentFingerprint: "content-report",
    },
    {
      messageType: "audio",
      fileName: "Voice message",
      fileType: "audio/webm",
      fileSize: 2200,
      lastModified: 444,
      contentFingerprint: "content-voice",
    },
  ];

  for (const testCase of cases) {
    const identity = buildMessageSendIdentity({
      chatId: "chat-1",
      ...testCase,
    });
    const pending = { ...identity, messageRef };

    assert.equal(
      shouldReusePendingSendIdentity(
        pending,
        buildMessageSendIdentity({ chatId: "chat-1", ...testCase })
      ),
      true,
      `same ${testCase.messageType} send should reuse identity`
    );

    assert.equal(
      shouldReusePendingSendIdentity(
        pending,
        buildMessageSendIdentity({ chatId: "chat-2", ...testCase })
      ),
      false,
      `different chat should not reuse ${testCase.messageType} identity`
    );

    const changedCase =
      testCase.messageType === "text"
        ? { ...testCase, text: "different" }
        : { ...testCase, fileName: "different-name" };

    assert.equal(
      shouldReusePendingSendIdentity(
        pending,
        buildMessageSendIdentity({ chatId: "chat-1", ...changedCase })
      ),
      false,
      `different ${testCase.messageType} content should not reuse identity`
    );
  }
});

test("attachment content fingerprint is stable for the same bytes and differs for new bytes", async () => {
  const encoder = new TextEncoder();
  const makeAttachment = (content) => ({
    arrayBuffer: async () => encoder.encode(content).buffer,
  });
  const firstAttachment = makeAttachment("attachment-A");
  const secondAttachment = makeAttachment("attachment-B");

  const firstFingerprint =
    await getAttachmentContentFingerprint(firstAttachment);
  const retryFingerprint =
    await getAttachmentContentFingerprint(firstAttachment);
  const secondFingerprint =
    await getAttachmentContentFingerprint(secondAttachment);

  assert.match(firstFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(retryFingerprint, firstFingerprint);
  assert.notEqual(secondFingerprint, firstFingerprint);
});

test("attachments with matching metadata but different contents do not reuse pending identity", async () => {
  const encoder = new TextEncoder();
  const makeAttachment = (content) => ({
    arrayBuffer: async () => encoder.encode(content).buffer,
  });
  const firstAttachment = makeAttachment("attachment-A");
  const secondAttachment = makeAttachment("attachment-B");
  const firstFingerprint =
    await getAttachmentContentFingerprint(firstAttachment);
  const secondFingerprint =
    await getAttachmentContentFingerprint(secondAttachment);
  const retryFingerprint =
    await getAttachmentContentFingerprint(firstAttachment);
  const matchingFileSize =
    encoder.encode("attachment-A").byteLength;
  const messageRef = { id: "pending-message" };
  const cases = [
    {
      messageType: "image",
      fileName: "photo.png",
      fileType: "image/png",
      fileSize: matchingFileSize,
      lastModified: 111,
    },
    {
      messageType: "video",
      fileName: "clip.mp4",
      fileType: "video/mp4",
      fileSize: matchingFileSize,
      lastModified: 222,
    },
    {
      messageType: "file",
      fileName: "report.pdf",
      fileType: "application/pdf",
      fileSize: matchingFileSize,
      lastModified: 333,
    },
    {
      messageType: "audio",
      fileName: "Voice message",
      fileType: "audio/webm",
      fileSize: matchingFileSize,
      lastModified: 444,
    },
  ];

  for (const testCase of cases) {
    const firstIdentity = buildMessageSendIdentity({
      chatId: "chat-1",
      ...testCase,
      contentFingerprint: firstFingerprint,
    });
    const pending = { ...firstIdentity, messageRef };

    assert.equal(
      shouldReusePendingSendIdentity(
        pending,
        buildMessageSendIdentity({
          chatId: "chat-1",
          ...testCase,
          contentFingerprint: secondFingerprint,
        })
      ),
      false,
      `different ${testCase.messageType} bytes must not reuse identity`
    );

    assert.equal(
      shouldReusePendingSendIdentity(
        pending,
        buildMessageSendIdentity({
          chatId: "chat-1",
          ...testCase,
          contentFingerprint: retryFingerprint,
        })
      ),
      true,
      `same ${testCase.messageType} bytes must reuse identity`
    );
  }
});

const retryMessageCases = [
  {
    messageType: "text",
    messageData: { text: "hello", messageType: "text" },
  },
  {
    messageType: "image",
    messageData: {
      imageUrl: "https://example.test/photo.png",
      fileName: "photo.png",
      fileType: "image/png",
      fileSize: 1200,
      messageType: "image",
    },
  },
  {
    messageType: "video",
    messageData: {
      videoUrl: "https://example.test/clip.mp4",
      fileName: "clip.mp4",
      fileType: "video/mp4",
      fileSize: 6400,
      messageType: "video",
    },
  },
  {
    messageType: "file",
    messageData: {
      fileUrl: "https://example.test/report.pdf",
      fileName: "report.pdf",
      fileType: "application/pdf",
      fileSize: 3400,
      messageType: "file",
    },
  },
  {
    messageType: "audio",
    messageData: {
      audioUrl: "https://example.test/voice.webm",
      fileName: "Voice message",
      fileType: "audio/webm",
      fileSize: 2200,
      messageType: "audio",
    },
  },
];

for (const { messageType, messageData } of retryMessageCases) {
  test(`retrying the ${messageType} send does not duplicate the message or incoming sequence`, async () => {
    const fake = createFakeFirestoreTransaction();
    const chatRef = { type: "chat", id: "chat-1" };
    const messageRef = { type: "message", id: `message-${messageType}` };

    fake.chats.set("chat-1", {
      participants: ["sender", "recipient"],
      incomingSeq: { recipient: 4 },
    });

    const options = {
      transaction: fake.transaction,
      chatRef,
      messageRef,
      messageData,
      senderId: "sender",
      createdAt: "created-at",
      updatedAt: "updated-at",
    };

    const sendOnce = async () => {
      const result =
        await applyChatMessageSendTransaction(options);

      if (result.committed) {
        // The commit succeeded, but the client did not receive confirmation.
        throw new Error("client did not receive confirmation");
      }

      return result;
    };

    await assert.rejects(
      sendOnce,
      /client did not receive confirmation/
    );

    const retryResult = await sendOnce();

    assert.equal(retryResult.duplicate, true);
    assert.equal(retryResult.committed, false);
    assert.equal(fake.messages.size, 1);
    assert.equal(
      fake.chats.get("chat-1").incomingSeq.recipient,
      5
    );

    const storedMessage = fake.messages.get(messageRef.id);
    assert.equal(storedMessage.messageType, messageType);
    assert.equal(storedMessage.recipientSeq, 5);
    assert.equal(storedMessage.senderId, "sender");

    for (const [key, value] of Object.entries(messageData)) {
      assert.equal(storedMessage[key], value);
    }
  });
}

test("sender and receiver unread badge appears for each new send and clears after read", async () => {
  const fake = createFakeFirestoreTransaction();
  const chatRef = { type: "chat", id: "chat-1" };
  const chat = {
    participants: ["sender", "recipient"],
    incomingSeq: {},
    readSeq: {},
    legacyUnreadCount: {},
  };

  fake.chats.set("chat-1", chat);

  const send = async (id, text) => {
    const messageRef = { type: "message", id };
    await applyChatMessageSendTransaction({
      transaction: fake.transaction,
      chatRef,
      messageRef,
      messageData: { text, messageType: "text" },
      senderId: "sender",
      createdAt: "created-at",
      updatedAt: "updated-at",
    });
  };

  // Receiver stays on the conversation list while the sender sends.
  await send("message-1", "first");

  let currentChat = fake.chats.get("chat-1");
  assert.equal(currentChat.incomingSeq.recipient, 1);
  assert.equal(getConversationUnreadCount(currentChat, "recipient"), 1);
  assert.equal(getConversationUnreadCount(currentChat, "sender"), 0);

  // Receiver opens the conversation and reads it.
  currentChat = {
    ...currentChat,
    readSeq: { recipient: 1 },
    legacyUnreadCount: { recipient: 0 },
    legacyReadAt: { recipient: "read-at" },
  };
  fake.chats.set("chat-1", currentChat);
  assert.equal(getConversationUnreadCount(currentChat, "recipient"), 0);

  // Receiver returns to the list and the sender sends again.
  await send("message-2", "second");

  currentChat = fake.chats.get("chat-1");
  assert.equal(currentChat.incomingSeq.recipient, 2);
  assert.equal(getConversationUnreadCount(currentChat, "recipient"), 1);
  assert.equal(getConversationUnreadCount(currentChat, "sender"), 0);
});
