import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  deleteField,
  runTransaction,
} from "firebase/firestore";
import {
  applyChatMessageSendTransaction,
  getConversationUnreadCount,
} from "../../src/utils/messageUnread.js";

const here = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(resolve(here, "../../firestore.rules"), "utf8");
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-inclura-stage2b-messages",
    firestore: {
      host: "127.0.0.1",
      port: 8080,
      rules,
    },
  });
});

after(async () => {
  await env?.cleanup();
});

async function seedChat(chatId, overrides = {}) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "chats", chatId), {
      participants: ["alice", "bob"],
      participantNames: {
        alice: "Alice",
        bob: "Bob",
      },
      participantProfiles: {
        alice: {
          displayName: "Alice",
          photoURL: "",
        },
        bob: {
          displayName: "Bob",
          photoURL: "",
        },
      },
      createdBy: "alice",
      updatedAt: new Date(),
      lastMessage: "",
      lastSenderId: "",
      incomingSeq: {
        alice: 0,
        bob: 0,
      },
      readSeq: {
        alice: 0,
        bob: 0,
      },
      legacyUnreadCount: {
        alice: 0,
        bob: 0,
      },
      lastMessageId: "",
      ...overrides,
    });
  });
}

function userDb(uid) {
  return env.authenticatedContext(uid, {
    email_verified: true,
  }).firestore();
}

function messagePayload(senderId, recipientSeq, text = "hello") {
  return {
    text,
    senderId,
    createdAt: serverTimestamp(),
    status: "sent",
    readBy: [senderId],
    messageType: "text",
    recipientSeq,
  };
}

test("valid sends create messages and increment the recipient sequence", async () => {
  const chatId = "stage2b-valid-send";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  const chatRef = doc(aliceDb, "chats", chatId);
  const firstMessageRef = doc(
    collection(aliceDb, "chats", chatId, "messages")
  );
  const firstBatch = writeBatch(aliceDb);
  firstBatch.set(
    firstMessageRef,
    messagePayload("alice", 1, "first")
  );
  firstBatch.update(chatRef, {
    incomingSeq: {
      alice: 0,
      bob: 1,
    },
    lastMessageId: firstMessageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(firstBatch.commit());

  const bobDb = userDb("bob");
  const secondMessageRef = doc(
    collection(bobDb, "chats", chatId, "messages")
  );
  const secondBatch = writeBatch(bobDb);
  secondBatch.set(
    secondMessageRef,
    messagePayload("bob", 1, "reply")
  );
  secondBatch.update(doc(bobDb, "chats", chatId), {
    incomingSeq: {
      alice: 1,
      bob: 1,
    },
    lastMessageId: secondMessageRef.id,
    lastSenderId: "bob",
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(secondBatch.commit());
});

test("participants can advance their own read boundary and legacy read marker", async () => {
  const chatId = "stage2b-valid-read";
  await seedChat(chatId, {
    incomingSeq: {
      alice: 0,
      bob: 5,
    },
    lastMessageId: "message-5",
    lastSenderId: "alice",
  });

  const bobDb = userDb("bob");
  await assertSucceeds(
    updateDoc(doc(bobDb, "chats", chatId), {
      "readSeq.bob": 3,
      "legacyUnreadCount.bob": 0,
      "legacyReadAt.bob": new Date(),
      "legacyReadIds.bob": ["legacy-message-1"],
      "legacyRefreshStartedAt.bob": new Date(),
      "legacyRefreshCompletedAt.bob": new Date(),
    })
  );

  const snapshot = await doc(bobDb, "chats", chatId);
  const data = await getDoc(snapshot);
  assert.equal(data.data().readSeq.bob, 3);
  assert.equal(data.data().legacyUnreadCount.bob, 0);
  assert.ok(data.data().legacyRefreshStartedAt.bob);
  assert.ok(data.data().legacyRefreshCompletedAt.bob);
});

test("participants cannot change another participant's sequence or unread fields", async () => {
  const chatId = "stage2b-unauthorized";
  await seedChat(chatId, {
    incomingSeq: {
      alice: 0,
      bob: 1,
    },
    lastMessageId: "existing-message",
  });

  const aliceDb = userDb("alice");

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "readSeq.bob": 5,
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyUnreadCount.bob": 5,
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "incomingSeq.alice": 5,
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyReadAt.bob": new Date(),
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyReadIds.bob": ["forged"],
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyRefreshVersion.bob": 1,
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyRefreshStartedAt.bob": new Date(),
    })
  );

  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyRefreshCompletedAt.bob": new Date(),
    })
  );
});

test("participants can increment only their own refresh version", async () => {
  const chatId = "stage2b-refresh-version";
  await seedChat(chatId);

  const bobDb = userDb("bob");
  await assertSucceeds(
    updateDoc(doc(bobDb, "chats", chatId), {
      "legacyRefreshVersion.bob": 1,
    })
  );

  const aliceDb = userDb("alice");
  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyRefreshVersion.bob": 2,
    })
  );
});

test("a sequence increment without a matching message creation is rejected", async () => {
  const chatId = "stage2b-no-message";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      incomingSeq: {
        alice: 0,
        bob: 1,
      },
      lastMessageId: "missing-message",
      lastSenderId: "alice",
      updatedAt: serverTimestamp(),
    })
  );
});

test("a send batch cannot also change the recipient's read fields", async () => {
  const chatId = "stage2b-mixed-send-read";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  const chatRef = doc(aliceDb, "chats", chatId);
  const messageRef = doc(
    collection(aliceDb, "chats", chatId, "messages")
  );
  const batch = writeBatch(aliceDb);
  batch.set(messageRef, messagePayload("alice", 1));
  batch.update(chatRef, {
    incomingSeq: {
      alice: 0,
      bob: 1,
    },
    "readSeq.bob": 1,
    lastMessageId: messageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertFails(batch.commit());
});

test("a message with a mismatched or invalid recipientSeq is rejected", async () => {
  const chatId = "stage2b-mismatch";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  const chatRef = doc(aliceDb, "chats", chatId);
  const mismatchMessageRef = doc(
    collection(aliceDb, "chats", chatId, "messages")
  );
  const mismatchBatch = writeBatch(aliceDb);
  mismatchBatch.set(
    mismatchMessageRef,
    messagePayload("alice", 1)
  );
  mismatchBatch.update(chatRef, {
    incomingSeq: {
      alice: 0,
      bob: 2,
    },
    lastMessageId: mismatchMessageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertFails(mismatchBatch.commit());

  const invalidMessageRef = doc(
    collection(aliceDb, "chats", chatId, "messages")
  );
  const invalidBatch = writeBatch(aliceDb);
  invalidBatch.set(
    invalidMessageRef,
    messagePayload("alice", 0)
  );
  invalidBatch.update(chatRef, {
    incomingSeq: {
      alice: 0,
      bob: 1,
    },
    lastMessageId: invalidMessageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertFails(invalidBatch.commit());
});
test("participants cannot delete an existing read-state map", async () => {
  const chatId = "stage2b-no-delete-map";
  await seedChat(chatId, {
    legacyReadAt: { alice: new Date(), bob: new Date() },
    legacyReadIds: { alice: ["a"], bob: ["b"] },
    legacyRefreshVersion: { alice: 1, bob: 1 },
    legacyRefreshStartedAt: { alice: new Date(), bob: new Date() },
    legacyRefreshCompletedAt: { alice: new Date(), bob: new Date() },
  });

  const bobDb = userDb("bob");
  const chatRef = doc(bobDb, "chats", chatId);

  for (const field of [
    "readSeq",
    "legacyUnreadCount",
    "legacyReadAt",
    "legacyReadIds",
    "legacyRefreshVersion",
    "legacyRefreshStartedAt",
    "legacyRefreshCompletedAt",
  ]) {
    await assertFails(
      updateDoc(chatRef, {
        [field]: deleteField(),
      })
    );
  }
});

test("older chats without read-state maps remain compatible", async () => {
  const chatId = "stage2b-legacy-compatible";
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "chats", chatId), {
      participants: ["alice", "bob"],
      participantNames: { alice: "Alice", bob: "Bob" },
      participantProfiles: {
        alice: { displayName: "Alice", photoURL: "" },
        bob: { displayName: "Bob", photoURL: "" },
      },
      createdBy: "alice",
      updatedAt: new Date(),
      lastMessage: "",
      lastSenderId: "",
      incomingSeq: { alice: 0, bob: 0 },
      lastMessageId: "",
    });
  });

  const bobDb = userDb("bob");
  await assertSucceeds(
    updateDoc(doc(bobDb, "chats", chatId), {
      "readSeq.bob": 0,
      "legacyUnreadCount.bob": 0,
    })
  );

  const snapshot = await getDoc(doc(bobDb, "chats", chatId));
  assert.equal(snapshot.data().readSeq.bob, 0);
});

test("a participant readSeq cannot exceed their incomingSeq", async () => {
  const chatId = "stage2b-readseq-bound";
  await seedChat(chatId, {
    incomingSeq: { alice: 0, bob: 2 },
  });

  const bobDb = userDb("bob");
  const chatRef = doc(bobDb, "chats", chatId);

  await assertFails(
    updateDoc(chatRef, {
      "readSeq.bob": 3,
    })
  );

  await assertSucceeds(
    updateDoc(chatRef, {
      "readSeq.bob": 2,
    })
  );

  const snapshot = await getDoc(chatRef);
  assert.equal(snapshot.data().readSeq.bob, 2);
});

test("participants can still modify only their authorized read-state entries", async () => {
  const chatId = "stage2b-authorized-entries";
  await seedChat(chatId, {
    incomingSeq: { alice: 0, bob: 4 },
  });

  const bobDb = userDb("bob");
  await assertSucceeds(
    updateDoc(doc(bobDb, "chats", chatId), {
      "legacyRefreshVersion.bob": 1,
      "legacyRefreshStartedAt.bob": new Date(),
      "legacyRefreshCompletedAt.bob": new Date(),
      "legacyReadAt.bob": new Date(),
      "legacyReadIds.bob": ["m1"],
    })
  );

  const aliceDb = userDb("alice");
  await assertFails(
    updateDoc(doc(aliceDb, "chats", chatId), {
      "legacyRefreshVersion.bob": 2,
    })
  );
});

test("a sender can send again after the receiver advances their own read state", async () => {
  const chatId = "stage2b-send-after-read";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  const bobDb = userDb("bob");

  const firstMessageRef = doc(
    collection(aliceDb, "chats", chatId, "messages"),
    "message-1"
  );
  const firstBatch = writeBatch(aliceDb);
  firstBatch.set(firstMessageRef, messagePayload("alice", 1, "first"));
  firstBatch.update(doc(aliceDb, "chats", chatId), {
    incomingSeq: { alice: 0, bob: 1 },
    lastMessageId: firstMessageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(firstBatch.commit());

  // Bob opens the conversation and records his read state.
  await assertSucceeds(
    updateDoc(doc(bobDb, "chats", chatId), {
      "readSeq.bob": 1,
      "legacyUnreadCount.bob": 0,
      "legacyReadAt.bob": new Date(),
      "legacyReadIds.bob": ["message-1"],
      "legacyRefreshVersion.bob": 1,
      "legacyRefreshStartedAt.bob": new Date(),
      "legacyRefreshCompletedAt.bob": new Date(),
    })
  );

  // Alice sends a second message while Bob's read-state maps exist.
  const secondMessageRef = doc(
    collection(aliceDb, "chats", chatId, "messages"),
    "message-2"
  );
  const secondBatch = writeBatch(aliceDb);
  secondBatch.set(secondMessageRef, messagePayload("alice", 2, "second"));
  secondBatch.update(doc(aliceDb, "chats", chatId), {
    incomingSeq: { alice: 0, bob: 2 },
    lastMessageId: secondMessageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(secondBatch.commit());

  const snapshot = await getDoc(doc(bobDb, "chats", chatId));
  assert.equal(snapshot.data().incomingSeq.bob, 2);
  assert.equal(snapshot.data().readSeq.bob, 1);
});

test("a participant can still update shared chat fields when only the other participant has read-state timestamps", async () => {
  const chatId = "stage2b-other-timestamps";
  await seedChat(chatId, {
    legacyReadAt: { bob: new Date() },
    legacyRefreshStartedAt: { bob: new Date() },
    legacyRefreshCompletedAt: { bob: new Date() },
  });

  const aliceDb = userDb("alice");
  await assertSucceeds(
    updateDoc(doc(aliceDb, "chats", chatId), {
      lastMessage: "updated preview",
      lastSenderId: "alice",
      updatedAt: serverTimestamp(),
    })
  );
});

test("the application send transaction increments only the recipient unread count without duplicating on retry", async () => {
  const chatId = "stage2b-app-send-transaction";
  await seedChat(chatId);

  const aliceDb = userDb("alice");
  const chatRef = doc(aliceDb, "chats", chatId);
  const messageRef = doc(
    collection(aliceDb, "chats", chatId, "messages"),
    "app-message-1"
  );

  const send = () =>
    runTransaction(aliceDb, (transaction) =>
      applyChatMessageSendTransaction({
        transaction,
        chatRef,
        messageRef,
        messageData: {
          text: "hello from the app transaction",
          messageType: "text",
        },
        senderId: "alice",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

  const firstResult = await send();
  assert.equal(firstResult.committed, true);
  assert.equal(firstResult.recipientSeq, 1);

  const bobDb = userDb("bob");
  const chatSnapshot = await getDoc(doc(bobDb, "chats", chatId));
  const chatData = chatSnapshot.data();
  assert.equal(chatData.incomingSeq.bob, 1);
  assert.equal(chatData.incomingSeq.alice, 0);
  assert.equal(getConversationUnreadCount(chatData, "bob"), 1);
  assert.equal(getConversationUnreadCount(chatData, "alice"), 0);

  const messageSnapshot = await getDoc(
    doc(bobDb, "chats", chatId, "messages", "app-message-1")
  );
  assert.equal(messageSnapshot.data().recipientSeq, 1);

  const retryResult = await send();
  assert.equal(retryResult.committed, false);
  assert.equal(retryResult.duplicate, true);

  const retriedChat = await getDoc(doc(bobDb, "chats", chatId));
  assert.equal(retriedChat.data().incomingSeq.bob, 1);
  assert.equal(getConversationUnreadCount(retriedChat.data(), "bob"), 1);
});

test("a brand-new conversation accepts its first message transaction and sets the receiver sequence", async () => {
  const chatId = "alice_bob";
  const aliceDb = userDb("alice");
  const chatRef = doc(aliceDb, "chats", chatId);

  // Use the exact chat create payload from the Messages page.
  await assertSucceeds(
    setDoc(chatRef, {
      participants: ["alice", "bob"],
      participantNames: { alice: "Alice", bob: "Bob" },
      participantProfiles: {
        alice: { displayName: "Alice", photoURL: "" },
        bob: { displayName: "Bob", photoURL: "" },
      },
      createdBy: "alice",
      updatedAt: serverTimestamp(),
      lastMessage: "",
      lastSenderId: "",
    })
  );

  const messageRef = doc(
    collection(aliceDb, "chats", chatId, "messages"),
    "first-message"
  );
  const batch = writeBatch(aliceDb);
  batch.set(messageRef, messagePayload("alice", 1, "first"));
  batch.update(chatRef, {
    incomingSeq: { bob: 1 },
    lastMessageId: messageRef.id,
    lastSenderId: "alice",
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = userDb("bob");
  const chatSnapshot = await getDoc(doc(bobDb, "chats", chatId));
  assert.equal(chatSnapshot.data().incomingSeq.bob, 1);
  assert.equal(chatSnapshot.data().lastMessageId, "first-message");

  const messageSnapshot = await getDoc(
    doc(bobDb, "chats", chatId, "messages", "first-message")
  );
  assert.equal(messageSnapshot.data().recipientSeq, 1);
  assert.equal(messageSnapshot.data().text, "first");
});
