import test from "node:test";
import assert from "node:assert/strict";

import {
  getConversationUnreadCount,
  getMaxIncomingRecipientSeq,
  shouldReusePendingSend,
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
