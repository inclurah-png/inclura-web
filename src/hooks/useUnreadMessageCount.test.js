import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
  url: "http://localhost",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const subscriptions = [];

mock.module("firebase/firestore", {
  exports: {
    collection: (database, path) => ({ kind: "collection", database, path }),
    where: (field, operator, value) => ({ kind: "where", field, operator, value }),
    query: (base, ...clauses) => ({ kind: "query", base, clauses }),
    onSnapshot: (chatQuery, onNext, onError) => {
      const subscription = {
        query: chatQuery,
        onNext,
        onError,
        unsubscribed: false,
      };
      subscriptions.push(subscription);
      return () => {
        subscription.unsubscribed = true;
      };
    },
  },
});

mock.module(new URL("../firebase.js", import.meta.url).href, {
  exports: {
    db: { name: "fake-firestore" },
  },
});

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { act } = React;
const { default: useUnreadMessageCount } = await import(
  "./useUnreadMessageCount.js"
);

let latestState = null;

function HookHarness({ userId }) {
  latestState = useUnreadMessageCount(userId);
  return null;
}

async function mountHook(userId) {
  const container = document.getElementById("root");
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(HookHarness, { userId }));
  });
  return root;
}

async function rerender(root, userId) {
  await act(async () => {
    root.render(React.createElement(HookHarness, { userId }));
  });
}

async function emitSnapshot(subscription, docs) {
  await act(async () => {
    subscription.onNext({
      docs: docs.map(({ id, ...data }) => ({
        id,
        data: () => data,
      })),
    });
  });
}

function resetTestState() {
  subscriptions.length = 0;
  latestState = null;
}

test("unread hook subscribes for the signed-in user, reports loading, and cleans up on unmount", async () => {
  resetTestState();

  const root = await mountHook("bob");

  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].query.base.path, "chats");
  assert.equal(subscriptions[0].query.clauses[0].field, "participants");
  assert.equal(subscriptions[0].query.clauses[0].operator, "array-contains");
  assert.equal(subscriptions[0].query.clauses[0].value, "bob");
  assert.deepEqual(latestState, {
    unreadMessageCount: 0,
    loading: true,
    error: null,
  });

  await emitSnapshot(subscriptions[0], [
    {
      id: "chat-1",
      incomingSeq: { bob: 4, alice: 1 },
      readSeq: { bob: 1, alice: 0 },
      legacyUnreadCount: { bob: 0, alice: 0 },
    },
    {
      id: "chat-2",
      incomingSeq: { bob: 0, alice: 2 },
      readSeq: { bob: 0, alice: 2 },
      legacyUnreadCount: { bob: 2, alice: 0 },
    },
  ]);

  assert.deepEqual(latestState, {
    unreadMessageCount: 5,
    loading: false,
    error: null,
  });

  await act(async () => {
    root.unmount();
  });

  assert.equal(subscriptions[0].unsubscribed, true);
});

test("unread hook resets and resubscribes when the signed-in user changes", async () => {
  resetTestState();

  const root = await mountHook("bob");
  assert.equal(subscriptions.length, 1);
  const bobSubscription = subscriptions[0];

  await emitSnapshot(bobSubscription, [
    {
      id: "chat-1",
      incomingSeq: { bob: 5, alice: 1 },
      readSeq: { bob: 1, alice: 0 },
      legacyUnreadCount: { bob: 0, alice: 0 },
    },
  ]);
  assert.equal(latestState.unreadMessageCount, 4);

  await rerender(root, "alice");

  assert.equal(bobSubscription.unsubscribed, true);
  assert.equal(subscriptions.length, 2);
  assert.equal(subscriptions[1].query.clauses[0].value, "alice");
  assert.deepEqual(latestState, {
    unreadMessageCount: 0,
    loading: true,
    error: null,
  });

  // A stale callback from the old subscription must not change the new user's state.
  await act(async () => {
    bobSubscription.onNext({
      docs: [
        {
          id: "chat-1",
          data: () => ({
            incomingSeq: { bob: 9, alice: 1 },
            readSeq: { bob: 0, alice: 0 },
          }),
        },
      ],
    });
  });
  assert.equal(latestState.unreadMessageCount, 0);
  assert.equal(latestState.loading, true);

  await emitSnapshot(subscriptions[1], [
    {
      id: "chat-1",
      incomingSeq: { bob: 5, alice: 2 },
      readSeq: { bob: 1, alice: 2 },
      legacyUnreadCount: { bob: 0, alice: 3 },
    },
  ]);

  assert.deepEqual(latestState, {
    unreadMessageCount: 3,
    loading: false,
    error: null,
  });

  await act(async () => {
    root.unmount();
  });
});

test("unread hook clears the count and exposes subscription errors", async () => {
  resetTestState();

  const root = await mountHook("bob");
  const subscription = subscriptions[0];

  await emitSnapshot(subscription, [
    {
      id: "chat-1",
      incomingSeq: { bob: 4, alice: 0 },
      readSeq: { bob: 0, alice: 0 },
      legacyUnreadCount: { bob: 0, alice: 0 },
    },
  ]);
  assert.equal(latestState.unreadMessageCount, 4);

  await act(async () => {
    subscription.onError(new Error("permission-denied"));
  });

  assert.equal(latestState.unreadMessageCount, 0);
  assert.equal(latestState.loading, false);
  assert.equal(latestState.error?.message, "permission-denied");

  // An error from an old subscription must not affect the current state.
  await rerender(root, "alice");
  const aliceSubscription = subscriptions[1];
  await emitSnapshot(aliceSubscription, [
    {
      id: "chat-1",
      incomingSeq: { bob: 4, alice: 2 },
      readSeq: { bob: 0, alice: 2 },
      legacyUnreadCount: { bob: 0, alice: 0 },
    },
  ]);
  assert.equal(latestState.unreadMessageCount, 0);
  assert.equal(latestState.error, null);

  await act(async () => {
    subscription.onError(new Error("stale-error"));
  });
  assert.equal(latestState.unreadMessageCount, 0);
  assert.equal(latestState.error, null);

  await act(async () => {
    root.unmount();
  });
});

test("unread hook does not subscribe without a signed-in user", async () => {
  resetTestState();

  const root = await mountHook(null);

  assert.equal(subscriptions.length, 0);
  assert.deepEqual(latestState, {
    unreadMessageCount: 0,
    loading: false,
    error: null,
  });

  await act(async () => {
    root.unmount();
  });
});
