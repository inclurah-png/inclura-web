import test from "node:test";
import assert from "node:assert/strict";

import {
  areLegacyBoundaryIdsEqual,
  areLegacyTimestampsEqual,
  buildLegacyRefreshCommitUpdates,
  countLegacyUnreadFromQueryResults,
  getLegacyReadMarker,
  getNextLegacyRefreshVersion,
  hasUnseenMessageIds,
  hasUnseenMessageIdsOrTruncated,
  isLegacyRefreshCurrent,
  LEGACY_REFRESH_PAGE_SIZE,
  paginateLegacyUnreadMessages,
  shouldRefreshLegacyChat,
} from "./messageUnread.js";

const ts = (millis) => ({
  toMillis: () => millis,
  seconds: Math.floor(millis / 1000),
  nanoseconds: (millis % 1000) * 1000000,
});

const makeMessage = (id, overrides = {}) => ({
  id,
  senderId: "a",
  createdAt: ts(10000),
  readBy: [],
  status: "sent",
  ...overrides,
});

function compareMessages(first, second) {
  const firstTime = first.createdAt.toMillis();
  const secondTime = second.createdAt.toMillis();

  if (firstTime !== secondTime) {
    return firstTime - secondTime;
  }

  if (first.id === second.id) {
    return 0;
  }

  return first.id < second.id ? -1 : 1;
}

function createFakeMessageSource(initialMessages, options = {}) {
  const messages = [...initialMessages].sort(compareMessages);
  const servedIds = [];
  let pageCalls = 0;
  let tailCalls = 0;

  const fetchPage = async (cursor, pageSize) => {
    pageCalls += 1;

    if (options.onPage) {
      options.onPage({
        pageCalls,
        messages,
      });
    }

    const startIndex = cursor
      ? messages.findIndex((message) => message.id === cursor) + 1
      : 0;

    const page = messages.slice(
      startIndex,
      startIndex + pageSize
    );

    servedIds.push(...page.map((message) => message.id));

    return {
      docs: page,
      nextCursor:
        page.length > 0
          ? page[page.length - 1].id
          : null,
    };
  };

  const fetchTail = async (cursor) => {
    tailCalls += 1;

    const startIndex = cursor
      ? messages.findIndex((message) => message.id === cursor) + 1
      : 0;

    return {
      docs: messages.slice(startIndex, startIndex + 1),
    };
  };

  return {
    fetchPage,
    fetchTail,
    messages,
    servedIds,
    addMessage(message) {
      messages.push(message);
      messages.sort(compareMessages);
    },
    getPageCalls: () => pageCalls,
    getTailCalls: () => tailCalls,
  };
}

test("older refresh cannot overwrite a newer refresh result", () => {
  const initialChat = {
    legacyReadAt: { b: ts(10000) },
    legacyReadIds: { b: [] },
    legacyRefreshVersion: { b: 0 },
  };

  const refreshA = {
    version: getNextLegacyRefreshVersion(initialChat, "b"),
    expectedBoundaryAt: ts(10000),
    expectedBoundaryIds: [],
  };
  const afterA = {
    ...initialChat,
    legacyRefreshVersion: { b: refreshA.version },
  };

  const refreshB = {
    version: getNextLegacyRefreshVersion(afterA, "b"),
    expectedBoundaryAt: ts(10000),
    expectedBoundaryIds: [],
  };
  const afterB = {
    ...afterA,
    legacyRefreshVersion: { b: refreshB.version },
  };

  assert.equal(
    isLegacyRefreshCurrent(afterB, {
      userId: "b",
      expectedVersion: refreshA.version,
      expectedBoundaryAt: refreshA.expectedBoundaryAt,
      expectedBoundaryIds: refreshA.expectedBoundaryIds,
    }),
    false
  );

  assert.equal(
    isLegacyRefreshCurrent(afterB, {
      userId: "b",
      expectedVersion: refreshB.version,
      expectedBoundaryAt: refreshB.expectedBoundaryAt,
      expectedBoundaryIds: refreshB.expectedBoundaryIds,
    }),
    true
  );
});

test("two devices refreshing the same conversation only commit the latest version", () => {
  const chat = {
    legacyReadAt: { b: ts(10000) },
    legacyReadIds: { b: [] },
    legacyRefreshVersion: { b: 0 },
  };

  const deviceA = getNextLegacyRefreshVersion(chat, "b");
  const afterDeviceA = {
    ...chat,
    legacyRefreshVersion: { b: deviceA },
  };
  const deviceB = getNextLegacyRefreshVersion(afterDeviceA, "b");
  const afterDeviceB = {
    ...afterDeviceA,
    legacyRefreshVersion: { b: deviceB },
  };

  assert.equal(
    isLegacyRefreshCurrent(afterDeviceB, {
      userId: "b",
      expectedVersion: deviceA,
      expectedBoundaryAt: ts(10000),
      expectedBoundaryIds: [],
    }),
    false
  );
  assert.equal(
    isLegacyRefreshCurrent(afterDeviceB, {
      userId: "b",
      expectedVersion: deviceB,
      expectedBoundaryAt: ts(10000),
      expectedBoundaryIds: [],
    }),
    true
  );
});

test("a read invalidates an in-progress refresh", () => {
  const refreshVersion = 1;
  const readVersion = refreshVersion + 1;
  const chatAfterRead = {
    legacyRefreshVersion: { b: readVersion },
    legacyReadAt: { b: ts(20000) },
    legacyReadIds: { b: ["new-boundary-id"] },
    legacyUnreadCount: { b: 0 },
  };

  assert.equal(
    isLegacyRefreshCurrent(chatAfterRead, {
      userId: "b",
      expectedVersion: refreshVersion,
      expectedBoundaryAt: ts(10000),
      expectedBoundaryIds: [],
    }),
    false
  );
});

test("a legacy message arriving during pagination is included", async () => {
  const initialMessages = Array.from(
    { length: 600 },
    (_, index) =>
      makeMessage(`initial-${String(index).padStart(4, "0")}`, {
        createdAt: ts(10001 + index),
      })
  );

  const source = createFakeMessageSource(initialMessages, {
    onPage: ({ pageCalls, messages }) => {
      if (pageCalls === 1) {
        messages.push(
          makeMessage("arrived-during-refresh", {
            createdAt: ts(20000),
          })
        );
        messages.sort(compareMessages);
      }
    },
  });

  const result = await paginateLegacyUnreadMessages({
    fetchPage: source.fetchPage,
    fetchTail: source.fetchTail,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 601);
  assert.equal(result.documentsRead, 601);
  assert.equal(
    new Set(source.servedIds).size,
    601
  );
});

test("a message arriving after a short page is caught by the tail check", async () => {
  const initialMessages = Array.from(
    { length: 100 },
    (_, index) =>
      makeMessage(`initial-${String(index).padStart(4, "0")}`, {
        createdAt: ts(10001 + index),
      })
  );

  const source = createFakeMessageSource(initialMessages, {
    onPage: ({ pageCalls, messages }) => {
      if (pageCalls === 1) {
        messages.push(
          makeMessage("arrived-after-short-page", {
            createdAt: ts(20000),
          })
        );
        messages.sort(compareMessages);
      }
    },
  });

  const result = await paginateLegacyUnreadMessages({
    fetchPage: source.fetchPage,
    fetchTail: source.fetchTail,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 101);
  assert.equal(result.documentsRead, 101);
  assert.ok(source.getTailCalls() >= 1);
});

test("more than 500 messages sharing one timestamp are counted once", async () => {
  const sharedTimestamp = ts(15000);
  const messages = Array.from(
    { length: 501 },
    (_, index) =>
      makeMessage(`same-${String(index).padStart(4, "0")}`, {
        createdAt: sharedTimestamp,
      })
  );

  const source = createFakeMessageSource(messages);
  const result = await paginateLegacyUnreadMessages({
    fetchPage: source.fetchPage,
    fetchTail: source.fetchTail,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 501);
  assert.equal(result.documentsRead, 501);
  assert.equal(
    new Set(source.servedIds).size,
    501
  );
  assert.equal(source.servedIds.length, 501);
});

test("exact page-size multiples are counted correctly", async () => {
  for (const count of [500, 1000, 1500]) {
    const messages = Array.from(
      { length: count },
      (_, index) =>
        makeMessage(`multi-${String(index).padStart(5, "0")}`, {
          createdAt: ts(10001 + index),
        })
    );

    const source = createFakeMessageSource(messages);
    const result = await paginateLegacyUnreadMessages({
      fetchPage: source.fetchPage,
      fetchTail: source.fetchTail,
      userId: "b",
      boundaryAt: ts(10000),
      boundaryIds: [],
    });

    assert.equal(result.complete, true);
    assert.equal(result.unreadCount, count);
    assert.equal(result.documentsRead, count);
    assert.equal(
      result.pagesRead,
      Math.ceil(count / LEGACY_REFRESH_PAGE_SIZE) + 1
    );
    assert.equal(
      new Set(source.servedIds).size,
      count
    );
  }
});

test("incomplete pagination returns no partial unread count", async () => {
  const result = await paginateLegacyUnreadMessages({
    fetchPage: async () => null,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, false);
  assert.equal(result.unreadCount, null);
});

test("boundary comparison handles timestamp equality and boundary ID sets", () => {
  assert.equal(
    areLegacyTimestampsEqual(ts(1000), ts(1000)),
    true
  );
  assert.equal(
    areLegacyTimestampsEqual(ts(1000), ts(1001)),
    false
  );
  assert.equal(
    areLegacyBoundaryIdsEqual(
      ["b", "a"],
      ["a", "b"]
    ),
    true
  );
  assert.equal(
    areLegacyBoundaryIdsEqual(
      ["a"],
      ["a", "b"]
    ),
    false
  );
});

test("stale refresh stops reading more pages after cancellation", async () => {
  const messages = Array.from(
    { length: 1200 },
    (_, index) =>
      makeMessage(`cancel-${String(index).padStart(4, "0")}`, {
        createdAt: ts(10001 + index),
      })
  );
  const source = createFakeMessageSource(messages);
  let active = true;

  const result = await paginateLegacyUnreadMessages({
    fetchPage: async (cursor, pageSize) => {
      const page = await source.fetchPage(
        cursor,
        pageSize
      );
      active = false;
      return page;
    },
    fetchTail: source.fetchTail,
    shouldContinue: () => active,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.unreadCount, null);
  assert.equal(source.getPageCalls(), 1);
  assert.equal(source.getTailCalls(), 0);
});

// A late message can have a timestamp before the pagination cursor but after
// the refresh started. The bounded late-arrival query must detect its ID even
// when pagination already finished with an older cursor.
test("late message older than the cursor is detected as unseen", () => {
  const seenIds = new Set([
    "message-1",
    "message-2",
  ]);

  assert.equal(
    hasUnseenMessageIds(
      [
        { id: "message-1" },
        { id: "message-2" },
      ],
      seenIds
    ),
    false
  );

  assert.equal(
    hasUnseenMessageIds(
      [
        { id: "message-1" },
        { id: "late-older-message" },
      ],
      seenIds
    ),
    true
  );
});

// A pagination pass returns every seen ID so the caller can compare a bounded
// late-arrival query without rescanning the conversation history.
test("pagination returns seen IDs for reconciliation", async () => {
  const messages = Array.from(
    { length: 5 },
    (_, index) =>
      makeMessage(`seen-${index}`, {
        createdAt: ts(10001 + index),
      })
  );
  const source = createFakeMessageSource(messages);

  const result = await paginateLegacyUnreadMessages({
    fetchPage: source.fetchPage,
    fetchTail: source.fetchTail,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.seenIds.size, 5);
  for (let index = 0; index < 5; index += 1) {
    assert.equal(result.seenIds.has(`seen-${index}`), true);
  }
});

test("stopping before the first page prevents any page reads", async () => {
  let pageCalls = 0;

  const result = await paginateLegacyUnreadMessages({
    fetchPage: async () => {
      pageCalls += 1;
      return { docs: [], nextCursor: null };
    },
    shouldContinue: () => false,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.unreadCount, null);
  assert.equal(pageCalls, 0);
});

// More than 501 messages can arrive while pagination is running. The loop must
// finish all pages and count every message exactly once.
test("more than 501 messages arriving during pagination are counted", async () => {
  const initialMessages = Array.from(
    { length: 500 },
    (_, index) =>
      makeMessage(`initial-${String(index).padStart(4, "0")}`, {
        createdAt: ts(10001 + index),
      })
  );

  const source = createFakeMessageSource(initialMessages, {
    onPage: ({ pageCalls, messages }) => {
      if (pageCalls !== 1) {
        return;
      }

      for (let index = 0; index < 501; index += 1) {
        messages.push(
          makeMessage(`late-${String(index).padStart(4, "0")}`, {
            createdAt: ts(20000 + index),
          })
        );
      }

      messages.sort(compareMessages);
    },
  });

  const result = await paginateLegacyUnreadMessages({
    fetchPage: source.fetchPage,
    fetchTail: source.fetchTail,
    userId: "b",
    boundaryAt: ts(10000),
    boundaryIds: [],
  });

  assert.equal(result.complete, true);
  assert.equal(result.unreadCount, 1001);
  assert.equal(result.documentsRead, 1001);
  assert.equal(new Set(source.servedIds).size, 1001);
});

// The late-arrival query uses a limit. A full limit means the query may be
// truncated, so the refresh must retry instead of trusting a seen-only page.
test("a truncated late-arrival check forces a retry", () => {
  const seenIds = new Set(
    Array.from({ length: 500 }, (_, index) => `seen-${index}`)
  );
  const seenDocuments = Array.from(
    { length: 500 },
    (_, index) => ({ id: `seen-${index}` })
  );
  const truncatedDocuments = [
    ...seenDocuments,
    { id: "seen-500" },
  ];

  assert.equal(
    hasUnseenMessageIdsOrTruncated(
      seenDocuments,
      seenIds,
      501
    ),
    false
  );
  assert.equal(
    hasUnseenMessageIdsOrTruncated(
      truncatedDocuments,
      seenIds,
      501
    ),
    true
  );
  assert.equal(
    hasUnseenMessageIdsOrTruncated(
      [{ id: "unseen-message" }],
      seenIds,
      501
    ),
    true
  );
});

// If the refresh only stores the commit time, a message that arrives after the
// late check but before commit is older than the marker and is missed.
test("refresh completion marker uses the refresh start time", () => {
  const startedAt = ts(17000);
  const updates = buildLegacyRefreshCommitUpdates({
    userId: "b",
    startedAt,
    unreadCount: 4,
    currentUnreadCount: 2,
  });

  assert.equal(updates["legacyRefreshCompletedAt.b"], startedAt);
  assert.equal(updates["legacyUnreadCount.b"], 4);

  const unchanged = buildLegacyRefreshCommitUpdates({
    userId: "b",
    startedAt,
    unreadCount: 4,
    currentUnreadCount: 4,
  });

  assert.equal(unchanged["legacyRefreshCompletedAt.b"], startedAt);
  assert.equal("legacyUnreadCount.b" in unchanged, false);

  assert.equal(
    buildLegacyRefreshCommitUpdates({
      userId: "b",
      startedAt: null,
      unreadCount: 4,
      currentUnreadCount: 4,
    }),
    null
  );
  assert.equal(
    buildLegacyRefreshCommitUpdates({
      userId: "b",
      startedAt,
      unreadCount: null,
      currentUnreadCount: 4,
    }),
    null
  );
});

// Reconciliation must work when an older client failed to update lastSenderId
// and the preview still says the current user was the last sender.
test("reconciliation forces a refresh despite a stale preview sender", () => {
  const chat = {
    participants: ["alice", "bob"],
    lastSenderId: "bob",
    legacyReadAt: { bob: ts(10000) },
  };

  assert.equal(shouldRefreshLegacyChat(chat, "bob"), false);
  assert.equal(
    shouldRefreshLegacyChat(chat, "bob", { force: true }),
    true
  );

  const normalChat = {
    ...chat,
    lastSenderId: "alice",
  };

  assert.equal(shouldRefreshLegacyChat(normalChat, "bob"), true);
  assert.equal(
    shouldRefreshLegacyChat(
      { ...normalChat, legacyReadAt: {} },
      "bob",
      { force: true }
    ),
    false
  );
});

// The read boundary must include the newest loaded message of any sender so a
// read marker exists even when no incoming legacy message was loaded yet.
test("read marker uses the newest loaded message across senders", () => {
  const marker = getLegacyReadMarker([
    makeMessage("older-incoming", { createdAt: ts(1000) }),
    makeMessage("own-message", {
      senderId: "b",
      createdAt: ts(2000),
    }),
    makeMessage("tie-1", { createdAt: ts(3000) }),
    makeMessage("tie-2", { createdAt: ts(3000) }),
  ]);

  assert.equal(marker.boundaryAt.toMillis(), 3000);
  assert.deepEqual(marker.boundaryIds, ["tie-1", "tie-2"]);
  assert.deepEqual(getLegacyReadMarker([]), {
    boundaryAt: null,
    boundaryIds: [],
  });
});

test("failed query results do not become a complete count", () => {
  const result = countLegacyUnreadFromQueryResults(
    null,
    "b",
    {
      boundaryAt: ts(10000),
      boundaryIds: [],
    }
  );

  assert.equal(result.complete, false);
  assert.equal(result.unreadCount, null);
});