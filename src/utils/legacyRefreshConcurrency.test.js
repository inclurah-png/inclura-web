import test from "node:test";
import assert from "node:assert/strict";

import {
  areLegacyBoundaryIdsEqual,
  areLegacyTimestampsEqual,
  countLegacyUnreadFromQueryResults,
  getNextLegacyRefreshVersion,
  isLegacyRefreshCurrent,
  LEGACY_REFRESH_PAGE_SIZE,
  paginateLegacyUnreadMessages,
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