import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import ChatList from "../components/ChatList";
import ChatWindow from "../components/ChatWindow";
import {
  paginateLegacyUnreadMessages,
  hasUnseenMessageIdsOrTruncated,
  isLegacyRefreshCurrent,
  getNextLegacyRefreshVersion,
  shouldRefreshLegacyChat,
  buildLegacyRefreshCommitUpdates,
  getLegacyReadMarker,
  getMaxIncomingRecipientSeq,
  LEGACY_REFRESH_PAGE_SIZE,
} from "../utils/messageUnread";

import {
collection,
query,
where,
onSnapshot,
doc,
arrayUnion,
getDocs,
getDoc,
limit,
orderBy,
documentId,
startAfter,
setDoc,
serverTimestamp,
runTransaction,
} from "firebase/firestore";

import { onAuthStateChanged } from "firebase/auth";

import { db, auth } from "../firebase";

function Messages() {
const { t } = useTranslation();
const navigate = useNavigate();
const location = useLocation();

const [currentUser, setCurrentUser] =
useState(null);

const [selectedChat, setSelectedChat] =
useState(null);

const [chats, setChats] =
useState([]);

const [messages, setMessages] =
useState([]);

const [loadingChats, setLoadingChats] =
useState(true);

const [loadingMessages, setLoadingMessages] =
useState(false);

const [showNewConversation, setShowNewConversation] =
useState(false);

const [users, setUsers] =
useState([]);

const [userSearch, setUserSearch] =
useState("");

const [loadingUsers, setLoadingUsers] =
useState(false);

const [creatingChat, setCreatingChat] =
useState(false);

const [pageError, setPageError] =
useState(null);

const pageErrorCounterRef =
useRef(0);

function showPageError(message) {
  pageErrorCounterRef.current += 1;

  setPageError({
    id: pageErrorCounterRef.current,
    message,
  });
}

const newConversationTriggerRef =
useRef(null);

const newConversationDialogRef =
useRef(null);

const readPerformedRef =
useRef({
  chatId: null,
  done: false,
  lastBoundary: 0,
});

const readInFlightRef =
  useRef(false);
const pendingReadRef =
  useRef(null);

const legacyRefreshKeyRef =
useRef(new Map());

const refreshTokensRef = useRef(new Map());
const activeRefreshChatsRef = useRef(new Set());
const latestChatsRef = useRef([]);
const reconcileTriggerRef = useRef(new Set());
const reconcileRunningRef = useRef(false);
const [reconcileTick, setReconcileTick] =
useState(0);

const LEGACY_RECONCILE_INTERVAL_MS = 30000;

// =====================================================
// Authentication
// =====================================================

useEffect(() => {
const unsubscribe =
onAuthStateChanged(
auth,
(user) => {
setCurrentUser(user);

      if (!user) {
        setChats([]);
        setSelectedChat(null);
        setMessages([]);
      }
    }
  );

return () => unsubscribe();

}, []);

// Cancel obsolete refresh work when the user changes or the page closes.
useEffect(() => {
  return () => {
    for (const token of refreshTokensRef.current.values()) {
      token.cancelled = true;
    }

    refreshTokensRef.current.clear();
    activeRefreshChatsRef.current.clear();
    legacyRefreshKeyRef.current.clear();
    reconcileTriggerRef.current.clear();
    reconcileRunningRef.current = false;
    latestChatsRef.current = [];
    readPerformedRef.current = {
      chatId: null,
      done: false,
      lastBoundary: 0,
    };
    readInFlightRef.current = false;
    pendingReadRef.current = null;
  };
}, [currentUser?.uid]);

// =====================================================
// Load User Chats
// =====================================================

useEffect(() => {
if (!currentUser) {
setChats([]);
setLoadingChats(false);
return;
}

setLoadingChats(true);

const chatsQuery =
  query(
    collection(db, "chats"),
    where(
      "participants",
      "array-contains",
      currentUser.uid
    )
  );

const unsubscribe =
  onSnapshot(
    chatsQuery,
    (snapshot) => {
      const loadedChats =
        snapshot.docs.map(
          (docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })
        );

      loadedChats.sort(
        (a, b) => {
          const aTime =
            a.updatedAt?.toMillis
              ? a.updatedAt.toMillis()
              : 0;

          const bTime =
            b.updatedAt?.toMillis
              ? b.updatedAt.toMillis()
              : 0;

          return bTime - aTime;
        }
      );

      setChats(loadedChats);
      latestChatsRef.current = loadedChats;

      /*
       * Keep legacy unread badges accurate for messages sent by older clients.
       * Newer clients normally use recipientSeq, but older clients create
       * messages without it. Refresh only when an incoming message changes
       * the conversation, so this does not run on every keystroke or typing update.
       */
      if (currentUser?.uid) {
        void (async () => {
          for (const chat of loadedChats) {
            const isReconcileTriggered =
              reconcileTriggerRef.current.has(
                chat.id
              );

            if (isReconcileTriggered) {
              reconcileTriggerRef.current.delete(
                chat.id
              );
              legacyRefreshKeyRef.current.delete(
                chat.id
              );
            }

            // Reconciliation forces a refresh even when an older client failed
            // to update the chat preview and lastSenderId is stale.
            if (
              !shouldRefreshLegacyChat(
                chat,
                currentUser.uid,
                { force: isReconcileTriggered }
              )
            ) {
              continue;
            }

            const updatedAtMillis =
              chat.updatedAt?.toMillis
                ? chat.updatedAt.toMillis()
                : 0;

            const refreshKey =
              `${chat.lastSenderId || ""}:${updatedAtMillis}`;

            if (
              legacyRefreshKeyRef.current.get(
                chat.id
              ) === refreshKey
            ) {
              continue;
            }

            legacyRefreshKeyRef.current.set(
              chat.id,
              refreshKey
            );

            const chatRef =
              doc(
                db,
                "chats",
                chat.id
              );

            const previousToken =
              refreshTokensRef.current.get(
                chat.id
              );

            if (previousToken) {
              previousToken.cancelled = true;
            }

            const refreshToken = {
              cancelled: false,
            };

            refreshTokensRef.current.set(
              chat.id,
              refreshToken
            );
            activeRefreshChatsRef.current.add(
              chat.id
            );

            const isRefreshActive = () =>
              !refreshToken.cancelled;

            try {
              if (!isRefreshActive()) {
                continue;
              }

              const refreshStart =
                await runTransaction(
                  db,
                  async (transaction) => {
                    const chatSnapshot =
                      await transaction.get(
                        chatRef
                      );

                    if (
                      !chatSnapshot.exists() ||
                      !isRefreshActive()
                    ) {
                      return null;
                    }

                    const chatData =
                      chatSnapshot.data() || {};

                    const boundaryAt =
                      chatData.legacyReadAt?.[
                        currentUser.uid
                      ];

                    if (!boundaryAt) {
                      return null;
                    }

                    const nextVersion =
                      getNextLegacyRefreshVersion(
                        chatData,
                        currentUser.uid
                      );

                    transaction.update(
                      chatRef,
                      {
                        [
                          `legacyRefreshVersion.${currentUser.uid}`
                        ]:
                          nextVersion,
                        [
                          `legacyRefreshStartedAt.${currentUser.uid}`
                        ]:
                          serverTimestamp(),
                      }
                    );

                    return {
                      version:
                        nextVersion,
                      boundaryAt,
                      boundaryIds:
                        Array.isArray(
                          chatData.legacyReadIds?.[
                            currentUser.uid
                          ]
                        )
                          ? chatData.legacyReadIds[
                              currentUser.uid
                            ]
                          : [],
                    };
                  }
                );

              if (!refreshStart) {
                continue;
              }

              const startedSnapshot =
                await getDoc(chatRef);
              const startedAt =
                startedSnapshot.exists()
                  ? startedSnapshot.data()
                      ?.legacyRefreshStartedAt?.[
                      currentUser.uid
                    ]
                  : null;

              if (!isRefreshActive()) {
                continue;
              }

              if (!startedAt) {
                if (
                  refreshTokensRef.current.get(
                    chat.id
                  ) === refreshToken
                ) {
                  legacyRefreshKeyRef.current.delete(
                    chat.id
                  );
                }

                console.warn(
                  "Inclura legacy unread refresh skipped because its start time was unavailable."
                );
                continue;
              }

              const legacyRefreshBaseQuery = query(
                collection(
                  db,
                  "chats",
                  chat.id,
                  "messages"
                ),
                where(
                  "createdAt",
                  ">=",
                  refreshStart.boundaryAt
                ),
                orderBy("createdAt"),
                orderBy(documentId())
              );

              const fetchLegacyPage =
                async (
                  cursor,
                  pageSize
                ) => {
                  if (!isRefreshActive()) {
                    return null;
                  }

                  const pageQuery = cursor
                    ? query(
                        legacyRefreshBaseQuery,
                        startAfter(cursor),
                        limit(pageSize)
                      )
                    : query(
                        legacyRefreshBaseQuery,
                        limit(pageSize)
                      );

                  const messagesSnapshot =
                    await getDocs(
                      pageQuery
                    );

                  if (!isRefreshActive()) {
                    return null;
                  }

                  return {
                    docs:
                      messagesSnapshot.docs.map(
                        (messageDoc) => ({
                          id: messageDoc.id,
                          ...messageDoc.data(),
                        })
                      ),
                    nextCursor:
                      messagesSnapshot.docs
                        .length > 0
                        ? messagesSnapshot.docs[
                            messagesSnapshot
                              .docs.length - 1
                          ]
                        : null,
                  };
                };

              const fetchLegacyTail =
                async (cursor) => {
                  if (!cursor || !isRefreshActive()) {
                    return null;
                  }

                  const tailSnapshot =
                    await getDocs(
                      query(
                        legacyRefreshBaseQuery,
                        startAfter(cursor),
                        limit(1)
                      )
                    );

                  if (!isRefreshActive()) {
                    return null;
                  }

                  return {
                    docs:
                      tailSnapshot.docs.map(
                        (messageDoc) => ({
                          id: messageDoc.id,
                          ...messageDoc.data(),
                        })
                      ),
                  };
                };

              const legacyResult =
                await paginateLegacyUnreadMessages(
                  {
                    fetchPage:
                      fetchLegacyPage,
                    fetchTail:
                      fetchLegacyTail,
                    shouldContinue:
                      isRefreshActive,
                    userId:
                      currentUser.uid,
                    boundaryAt:
                      refreshStart.boundaryAt,
                    boundaryIds:
                      refreshStart.boundaryIds,
                    pageSize:
                      LEGACY_REFRESH_PAGE_SIZE,
                  }
                );

              if (!legacyResult.complete) {
                if (
                  !legacyResult.cancelled &&
                  refreshTokensRef.current.get(
                    chat.id
                  ) === refreshToken
                ) {
                  legacyRefreshKeyRef.current.delete(
                    chat.id
                  );
                }

                // Keep the existing count when pagination does not finish.
                console.warn(
                  legacyResult.cancelled
                    ? "Inclura legacy unread refresh cancelled because the conversation changed or the page closed."
                    : "Inclura legacy unread refresh skipped because pagination did not complete."
                );
                continue;
              }

              if (!isRefreshActive()) {
                continue;
              }

              // Detect messages that arrived after this refresh started, even when their timestamp sorts before the pagination cursor.
              const lateArrivalLimit =
                LEGACY_REFRESH_PAGE_SIZE + 1;
              const lateSnapshot =
                await getDocs(
                  query(
                    collection(
                      db,
                      "chats",
                      chat.id,
                      "messages"
                    ),
                    where(
                      "createdAt",
                      ">=",
                      startedAt
                    ),
                    orderBy("createdAt"),
                    orderBy(documentId()),
                    limit(lateArrivalLimit)
                  )
                );

              if (!isRefreshActive()) {
                continue;
              }

              const hasLateArrival =
                hasUnseenMessageIdsOrTruncated(
                  lateSnapshot.docs.map(
                    (messageDoc) => ({
                      id: messageDoc.id,
                    })
                  ),
                  legacyResult.seenIds,
                  lateArrivalLimit
                );

              if (hasLateArrival) {
                // Start a new bounded refresh from the same read boundary.
                reconcileTriggerRef.current.add(
                  chat.id
                );
                legacyRefreshKeyRef.current.delete(
                  chat.id
                );
                setReconcileTick(
                  (tick) => tick + 1
                );
                continue;
              }

              if (!isRefreshActive()) {
                continue;
              }

              const committed =
                await runTransaction(
                  db,
                  async (transaction) => {
                    const chatSnapshot =
                      await transaction.get(
                        chatRef
                      );

                    if (
                      !chatSnapshot.exists() ||
                      !isRefreshActive()
                    ) {
                      return false;
                    }

                    const chatData =
                      chatSnapshot.data() || {};

                    if (
                      !isLegacyRefreshCurrent(
                        chatData,
                        {
                          userId:
                            currentUser.uid,
                          expectedVersion:
                            refreshStart.version,
                          expectedBoundaryAt:
                            refreshStart.boundaryAt,
                          expectedBoundaryIds:
                            refreshStart.boundaryIds,
                        }
                      )
                    ) {
                      return false;
                    }

                    const currentUnreadCount =
                      Number(
                        chatData.legacyUnreadCount?.[
                          currentUser.uid
                        ]
                      ) || 0;

                    const updates =
                      buildLegacyRefreshCommitUpdates({
                        userId: currentUser.uid,
                        startedAt,
                        unreadCount:
                          legacyResult.unreadCount,
                        currentUnreadCount,
                      });

                    if (!updates) {
                      return false;
                    }

                    transaction.update(
                      chatRef,
                      updates
                    );

                    return true;
                  }
                );

              if (!committed) {
                console.warn(
                  "Inclura legacy unread refresh skipped because a newer refresh, message, or read changed the conversation."
                );
              }
            } catch (error) {
              console.error(
                "Inclura Legacy Unread Count Error:",
                error
              );

              if (
                refreshTokensRef.current.get(
                  chat.id
                ) === refreshToken
              ) {
                legacyRefreshKeyRef.current.delete(
                  chat.id
                );
              }
            } finally {
              if (
                refreshTokensRef.current.get(
                  chat.id
                ) === refreshToken
              ) {
                refreshTokensRef.current.delete(
                  chat.id
                );
                activeRefreshChatsRef.current.delete(
                  chat.id
                );
              }
            }
          }
        })();
      }

      /*
       * Keep the currently selected conversation
       * synchronized with the newest Firestore data.
       */
      setSelectedChat(
        (currentSelectedChat) => {
          if (!currentSelectedChat) {
            return currentSelectedChat;
          }

          const refreshedSelectedChat =
            loadedChats.find(
              (chat) =>
                chat.id ===
                currentSelectedChat.id
            );

          return (
            refreshedSelectedChat ||
            currentSelectedChat
          );
        }
      );

      setLoadingChats(false);
    },
    (error) => {
      console.error(
        "Inclura Messages Chat Load Error:",
        error
      );

      setChats([]);
      setLoadingChats(false);
    }
  );

return () => unsubscribe();

}, [
currentUser,
reconcileTick,
]);

// Bounded reconciliation: detect new messages even when an older client does not update the chat preview.
useEffect(() => {
  if (!currentUser?.uid) {
    return undefined;
  }

  let active = true;
  const uid = currentUser.uid;

  const interval = setInterval(async () => {
    if (!active || reconcileRunningRef.current) {
      return;
    }

    reconcileRunningRef.current = true;

    try {
      const chats = latestChatsRef.current;
      let foundNewMessages = false;

      for (const chat of chats) {
        if (!active) {
          break;
        }

        if (
          !Array.isArray(chat.participants) ||
          !chat.participants.includes(uid)
        ) {
          continue;
        }

        if (
          activeRefreshChatsRef.current.has(
            chat.id
          ) ||
          reconcileTriggerRef.current.has(
            chat.id
          )
        ) {
          continue;
        }

        const legacyReadAt =
          chat.legacyReadAt?.[uid];
        const completedAt =
          chat.legacyRefreshCompletedAt?.[uid];

        if (!legacyReadAt || !completedAt) {
          continue;
        }

        try {
          const detectionSnapshot =
            await getDocs(
              query(
                collection(
                  db,
                  "chats",
                  chat.id,
                  "messages"
                ),
                where(
                  "createdAt",
                  ">=",
                  completedAt
                ),
                orderBy("createdAt"),
                orderBy(documentId()),
                limit(1)
              )
            );

          if (!active) {
            break;
          }

          if (detectionSnapshot.size > 0) {
            reconcileTriggerRef.current.add(
              chat.id
            );
            foundNewMessages = true;
          }
        } catch (error) {
          console.error(
            "Inclura Legacy Reconciliation Query Error:",
            error
          );
        }
      }

      if (active && foundNewMessages) {
        setReconcileTick((tick) => tick + 1);
      }
    } finally {
      reconcileRunningRef.current = false;
    }
  }, LEGACY_RECONCILE_INTERVAL_MS);

  return () => {
    active = false;
    reconcileRunningRef.current = false;
    clearInterval(interval);
  };
}, [currentUser?.uid]);

// =====================================================
// Load Messages For Selected Chat
// =====================================================

useEffect(() => {
let active = true;

if (
!currentUser ||
!selectedChat
) {
setMessages([]);
setLoadingMessages(false);
return () => {
  active = false;
};
}

// Clear stale messages immediately when switching conversations.
setMessages([]);
setLoadingMessages(true);

const selectedChatId =
  selectedChat.id;

const messagesQuery =
  query(
    collection(
      db,
      "chats",
      selectedChatId,
      "messages"
    )
  );

const unsubscribe =
  onSnapshot(
    messagesQuery,
    async (snapshot) => {
      if (!active) {
        return;
      }

      const loadedMessages =
        snapshot.docs
          .map(
            (docSnap) => {
              const data =
                docSnap.data();

              const readBy =
                Array.isArray(
                  data.readBy
                )
                  ? data.readBy
                  : [];

              const isOwnMessage =
                data.senderId ===
                currentUser.uid;

              const alreadyRead =
                readBy.includes(
                  currentUser.uid
                );

              // Read receipts are now handled by the per-recipient read transaction.
              void alreadyRead;

              return {
                id:
                  docSnap.id,
                ...data,
              };
            }
          );

      if (!active) {
        return;
      }

      loadedMessages.sort(
        (a, b) => {
          const aTime =
            a.createdAt?.toMillis
              ? a.createdAt.toMillis()
              : 0;

          const bTime =
            b.createdAt?.toMillis
              ? b.createdAt.toMillis()
              : 0;

          return aTime - bTime;
        }
      );

      if (!active) {
        return;
      }

      setMessages(
        loadedMessages
      );

      setLoadingMessages(false);

      if (
        active &&
        currentUser?.uid
      ) {
        const uid =
          currentUser.uid;

        if (
          readPerformedRef.current.chatId !==
          selectedChatId
        ) {
          readPerformedRef.current = {
            chatId:
              selectedChatId,
            done:
              false,
            lastBoundary:
              0,
          };
          pendingReadRef.current =
            null;
        }

        const runRead =
          async (messagesToRead) => {
            if (!active) {
              return;
            }

            if (
              readInFlightRef.current
            ) {
              pendingReadRef.current =
                messagesToRead;
              return;
            }

            readInFlightRef.current =
              true;

            const boundary =
              getMaxIncomingRecipientSeq(
                messagesToRead,
                uid
              );

            // Nothing new to mark as read.
            if (
              boundary <=
              readPerformedRef.current
                .lastBoundary &&
              readPerformedRef.current
                .done
            ) {
              readInFlightRef.current =
                false;
              return;
            }

            readPerformedRef.current.done =
              true;

            const chatRef =
              doc(
                db,
                "chats",
                selectedChatId
              );

            const readMarker =
              getLegacyReadMarker(
                messagesToRead
              );
            const legacyBoundaryAt =
              readMarker.boundaryAt;
            const legacyBoundaryIds =
              readMarker.boundaryIds;

            try {
              await runTransaction(
                db,
                async (transaction) => {
                  const chatSnapshot =
                    await transaction.get(
                      chatRef
                    );

                  if (
                    !chatSnapshot.exists()
                  ) {
                    return;
                  }

                  const chatData =
                    chatSnapshot.data() ||
                    {};

                  const currentReadSeq =
                    Number(
                      chatData.readSeq?.[
                        uid
                      ]
                    ) || 0;

                  const updates = {};

                  // Never move readSeq backwards, even under races.
                  if (
                    boundary >
                    currentReadSeq
                  ) {
                    updates[
                      `readSeq.${uid}`
                    ] = boundary;
                  }

                  // The conversation was opened and all currently loaded messages were read.
                  updates[
                    `legacyUnreadCount.${uid}`
                  ] = 0;

                  // Invalidate any refresh that started before this read.
                  updates[
                    `legacyRefreshVersion.${uid}`
                  ] = getNextLegacyRefreshVersion(
                    chatData,
                    uid
                  );

                  const existingBoundaryAt =
                    chatData.legacyReadAt?.[
                      uid
                    ] || null;
                  const existingCompletedAt =
                    chatData
                      .legacyRefreshCompletedAt?.[
                      uid
                    ] || null;

                  // Prevent older messages that were already read from being counted again.
                  // Use the newest loaded message and its document ID as the boundary.
                  if (
                    legacyBoundaryAt
                  ) {
                    updates[
                      `legacyReadAt.${uid}`
                    ] = legacyBoundaryAt;

                    updates[
                      `legacyReadIds.${uid}`
                    ] = legacyBoundaryIds;
                  } else if (
                    !existingBoundaryAt
                  ) {
                    updates[
                      `legacyReadAt.${uid}`
                    ] = new Date(0);

                    updates[
                      `legacyReadIds.${uid}`
                    ] = [];
                  }

                  // Do not move this marker to the commit time. A message that
                  // arrives during this read must stay visible to reconciliation.
                  if (
                    !existingCompletedAt
                  ) {
                    updates[
                      `legacyRefreshCompletedAt.${uid}`
                    ] =
                      legacyBoundaryAt ||
                      existingBoundaryAt ||
                      new Date(0);
                  }

                  if (
                    Object.keys(
                      updates
                    ).length > 0
                  ) {
                    transaction.update(
                      chatRef,
                      updates
                    );
                  }
                }
              );

              readPerformedRef.current.lastBoundary =
                Math.max(
                  readPerformedRef.current
                    .lastBoundary,
                  boundary
                );

              // The read invalidated any refresh that started before it. Stop its
              // page reads now instead of waiting for the next page check.
              const readRefreshToken =
                refreshTokensRef.current.get(
                  selectedChatId
                );

              if (readRefreshToken) {
                readRefreshToken.cancelled =
                  true;
                refreshTokensRef.current.delete(
                  selectedChatId
                );
              }

              activeRefreshChatsRef.current.delete(
                selectedChatId
              );
            } catch (error) {
              console.error(
                "Inclura Read Receipt Error:",
                error
              );

              // Allow a later snapshot or retry to attempt the read again.
              readPerformedRef.current.done =
                false;
            } finally {
              readInFlightRef.current = false;

              const pending =
                pendingReadRef.current;

              if (pending) {
                pendingReadRef.current =
                  null;
                // Retry with the latest loaded messages.
                void runRead(pending);
              }
            }
          };

        // Kick off a read for the current snapshot, or queue it if busy.
        void runRead(loadedMessages);
      }
    },
    (error) => {
      if (!active) {
        return;
      }

      console.error(
        "Inclura Messages Load Error:",
        error
      );

      setMessages([]);
      setLoadingMessages(false);
    }
  );

return () => {
  active = false;
  unsubscribe();
};

}, [
currentUser,
selectedChat?.id,
]);

// =====================================================
// Load Users For New Conversation
// =====================================================

async function loadUsers() {
if (!currentUser) {
return;
}

setLoadingUsers(true);

try {
  const usersQuery =
    query(
      collection(
        db,
        "memberDirectory"
      ),
      where("discoverable", "==", true),
      limit(50)
    );

  const snapshot =
    await getDocs(
      usersQuery
    );

  const loadedUsers =
    snapshot.docs
      .map(
        (docSnap) => ({
          id:
            docSnap.id,
          ...docSnap.data(),
        })
      )
      .filter(
        (user) =>
          user.id !==
          currentUser.uid
      );

  loadedUsers.sort(
    (a, b) => {
      const aName =
        String(
          a.fullName ||
          a.displayName ||
          a.username ||
          ""
        ).toLowerCase();

      const bName =
        String(
          b.fullName ||
          b.displayName ||
          b.username ||
          ""
        ).toLowerCase();

      return aName.localeCompare(
        bName
      );
    }
  );

  setUsers(
    loadedUsers
  );
} catch (error) {
  console.error(
    "Inclura User Search Error:",
    error
  );

  setUsers([]);
} finally {
  setLoadingUsers(false);
}

}

// =====================================================
// Open New Conversation
// =====================================================

async function openNewConversation() {
setShowNewConversation(true);
setUserSearch("");

if (users.length === 0) {
  await loadUsers();
}

}

// =====================================================
// Create Or Open Conversation
// =====================================================

async function startConversation(targetUser) {
if (
!currentUser ||
!targetUser ||
creatingChat
) {
return;
}

if (
  targetUser.id ===
  currentUser.uid
) {
  return;
}

setCreatingChat(true);

try {
  /*
   * Deterministic two-user chat ID.
   *
   * This prevents duplicate one-to-one
   * conversations between the same users.
   */
  const participantIds = [
    currentUser.uid,
    targetUser.id,
  ].sort();

  const chatId =
    participantIds.join("_");

  const chatRef =
    doc(
      db,
      "chats",
      chatId
    );

  const currentDisplayName =
    currentUser.displayName ||
    currentUser.email ||
    t(
      "messages.userFallback",
      {
        defaultValue:
          "Inclura User",
      }
    );

  const targetDisplayName =
    targetUser.fullName ||
    targetUser.displayName ||
    targetUser.username ||
    t(
      "messages.userFallback",
      {
        defaultValue:
          "Inclura User",
      }
    );

  const existingChatSnapshot = await getDoc(chatRef);
  let newChat;

  if (existingChatSnapshot.exists()) {
    const existingData = existingChatSnapshot.data() || {};
    if (
      !Array.isArray(existingData.participants) ||
      !participantIds.every((participantId) =>
        existingData.participants.includes(participantId)
      )
    ) {
      throw new Error("This conversation does not match its participants.");
    }

    // Reuse the existing chat without rewriting its creator or metadata.
    newChat = {
      id: chatId,
      ...existingData,
    };
  } else {
    const chatData = {
      participants: participantIds,
      participantNames: {
        [currentUser.uid]: currentDisplayName,
        [targetUser.id]: targetDisplayName,
      },
      participantProfiles: {
        [currentUser.uid]: {
          displayName: currentDisplayName,
          photoURL: currentUser.photoURL || "",
        },
        [targetUser.id]: {
          displayName: targetDisplayName,
          photoURL: targetUser.photoURL || "",
        },
      },
      createdBy: currentUser.uid,
      updatedAt: serverTimestamp(),
      lastMessage: "",
      lastSenderId: "",
    };

    await setDoc(chatRef, chatData);
    newChat = {
      id: chatId,
      ...chatData,
      updatedAt: null,
    };
  }

  setSelectedChat(
    newChat
  );

  setShowNewConversation(
    false
  );

  setUserSearch("");
} catch (error) {
  console.error(
    "Inclura Start Conversation Error:",
    error
  );

  showPageError(
    t(
      "messages.startConversationError",
      {
        defaultValue:
          "Unable to start the conversation. Please try again.",
      }
    )
  );
} finally {
  setCreatingChat(false);
}

}

// =====================================================
// Open a seller conversation requested by Marketplace
// =====================================================

useEffect(() => {
  const recipientId = location.state?.recipientId;

  if (!currentUser || !recipientId || recipientId === currentUser.uid) {
    return;
  }

  let active = true;

  async function openRequestedConversation() {
    try {
      const suppliedProfile = location.state?.recipientProfile;
      let targetProfile = null;

      // Mentor Hub supplies a privacy-safe public profile, avoiding an
      // unrestricted read of the member's private users/{uid} document.
      if (suppliedProfile?.id === recipientId) {
        targetProfile = suppliedProfile;
      } else {
        const recipientSnapshot = await getDoc(doc(db, "memberDirectory", recipientId));
        if (!recipientSnapshot.exists()) {
          throw new Error("This member is not yet listed in the public member directory.");
        }
        targetProfile = { id: recipientSnapshot.id, ...recipientSnapshot.data() };
      }

      if (!active) return;

      await startConversation(targetProfile);

      if (active) {
        navigate("/messages", { replace: true, state: null });
      }
    } catch (error) {
      console.error("Marketplace seller conversation could not be opened:", error);
      if (active) {
        showPageError(
        "Unable to open this seller conversation. You can find the seller from New Message."
      );
        navigate("/messages", { replace: true, state: null });
      }
    }
  }

  openRequestedConversation();

  return () => {
    active = false;
  };
}, [currentUser?.uid, location.state?.recipientId]);

// =====================================================
// New Conversation Modal Keyboard/Focus Management
// =====================================================

useEffect(() => {
  if (!showNewConversation) {
    if (
      newConversationTriggerRef.current
    ) {
      newConversationTriggerRef.current.focus();
    }

    return;
  }

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      setShowNewConversation(false);
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const dialog =
      newConversationDialogRef.current;

    if (!dialog) {
      return;
    }

    const focusableElements =
      Array.from(
        dialog.querySelectorAll(
          "a[href], button:not([disabled]), textarea, input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])"
        )
      ).filter((element) => {
        return (
          element.offsetParent !== null ||
          element.getClientRects().length > 0
        );
      });

    if (focusableElements.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const firstElement =
      focusableElements[0];

    const lastElement =
      focusableElements[
        focusableElements.length - 1
      ];

    const activeElement =
      document.activeElement;

    if (event.shiftKey) {
      if (
        activeElement ===
          firstElement ||
        !dialog.contains(activeElement)
      ) {
        event.preventDefault();
        lastElement.focus();
      }
    } else {
      if (
        activeElement ===
          lastElement ||
        !dialog.contains(activeElement)
      ) {
        event.preventDefault();
        firstElement.focus();
      }
    }
  }

  document.addEventListener(
    "keydown",
    handleKeyDown
  );

  return () => {
    document.removeEventListener(
      "keydown",
      handleKeyDown
    );
  };
}, [showNewConversation]);

// =====================================================
// Find Display Name
// =====================================================

function getUserDisplayName(user) {
return (
user.fullName ||
user.displayName ||
user.username ||
t(
"messages.userFallback",
{
defaultValue:
"Inclura User",
}
)
);
}

// =====================================================
// Filter New Conversation Users
// =====================================================

const filteredUsers = useMemo(
  () =>
    users.filter(
      (user) => {
        const search =
          userSearch
            .trim()
            .toLowerCase();

        if (!search) {
          return true;
        }

        const name =
          String(
            user.fullName || user.displayName || ""
          ).toLowerCase();

        const username =
          String(
            user.username ||
            ""
          ).toLowerCase();

        const category = String(user.category || "").toLowerCase();
        const accountType = String(user.accountType || "").toLowerCase();

        return (
          name.includes(search) ||
          username.includes(search) ||
          category.includes(search) ||
          accountType.includes(search)
        );
      }
    ),
  [users, userSearch]
);

const userDisplayNames = useMemo(
  () => {
    const names = {};

    for (const user of users) {
      names[user.id] =
        user.fullName ||
        user.displayName ||
        user.username ||
        t(
          "messages.userFallback",
          {
            defaultValue:
              "Inclura User",
          }
        );
    }

    return names;
  },
  [users, t]
);

// =====================================================
// Render
// =====================================================

return (
<div
style={{
minHeight: "100vh",
height: "100vh",
display: "flex",
flexDirection: "column",
background: "#020617",
color: "white",
overflow: "hidden",
}}
>

  {pageError && (
    <div
      key={pageError.id}
      role="alert"
      aria-live="assertive"
      style={{
        margin: "12px 20px 0",
        padding: "12px 16px",
        borderRadius: "12px",
        background: "#7f1d1d",
        color: "#fecaca",
        fontSize: "14px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        boxSizing: "border-box",
      }}
    >
      <span>{pageError.message}</span>
      <button
        type="button"
        onClick={() => setPageError(null)}
        aria-label={t("messages.dismissError", { defaultValue: "Dismiss error" })}
        style={{
          border: "none",
          background: "transparent",
          color: "#fecaca",
          cursor: "pointer",
          fontSize: "18px",
          lineHeight: 1,
          minWidth: "44px",
          minHeight: "44px",
        }}
      >
        ×
      </button>
    </div>
  )}

  {/* =================================================
      Messages Header
  ================================================= */}

  <header
    className="inclura-messages-header"
    style={{
      minHeight: "72px",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "16px",
      padding: "12px 20px",
      background: "#0f172a",
      borderBottom:
        "1px solid #1e293b",
      boxSizing: "border-box",
      flexShrink: 0,
    }}
  >

    <div>
      <h1
        style={{
          margin: 0,
          fontSize: "22px",
          fontWeight: "800",
        }}
      >
        💬{" "}
        {t(
          "messages.title",
          {
            defaultValue:
              "Messages",
          }
        )}
      </h1>

      <p
        style={{
          margin:
            "4px 0 0",
          color: "#94a3b8",
          fontSize: "13px",
        }}
      >
        {t(
          "messages.subtitle",
          {
            defaultValue:
              "Connect with mentors, friends, creators, organizations and other Inclura users.",
          }
        )}
      </p>
    </div>

    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
      <button type="button" onClick={() => navigate("/profile")} aria-label={t("messages.backToDashboard", { defaultValue: "Back to dashboard" })} style={{ border: "1px solid #334155", borderRadius: "12px", padding: "12px 14px", minWidth: "44px", minHeight: "44px", boxSizing: "border-box", background: "#1e293b", color: "#ffffff", fontWeight: "700", cursor: "pointer", whiteSpace: "nowrap" }}>← Dashboard</button>
      <button
      ref={newConversationTriggerRef}
      type="button"
      onClick={
        openNewConversation
      }
      aria-label={t(
        "messages.newMessage",
        {
          defaultValue:
            "New Message",
        }
      )}
      style={{
        border: "none",
        borderRadius: "12px",
        padding:
          "12px 18px",
        minWidth:
          "44px",
        minHeight:
          "44px",
        boxSizing:
          "border-box",
        background:
          "#38bdf8",
        color: "#020617",
        fontWeight: "800",
        cursor: "pointer",
        whiteSpace:
          "nowrap",
      }}
    >
      ✏️{" "}
      {t(
        "messages.newMessage",
        {
          defaultValue:
            "New Message",
        }
      )}
      </button>
    </div>

  </header>


  {/* =================================================
      Main Messages Workspace
  ================================================= */}

  <div
    style={{
      flex: 1,
      minHeight: 0,
      display: "flex",
      overflow: "hidden",
    }}
  >

    {/* =================================================
        Conversation List
    ================================================= */}

    <style>{`
      @media (max-width: 640px) {
        .inclura-messages-sidebar { width: 100% !important; min-width: 0 !important; max-width: 100% !important; flex: 1 1 100% !important; }
        .inclura-messages-sidebar.inclura-chat-open,
        .inclura-messages-chat.inclura-chat-closed { display: none !important; }
        .inclura-messages-chat.inclura-chat-open { display: flex !important; flex: 1 1 100% !important; width: 100% !important; max-width: 100% !important; }
        .inclura-messages-header { align-items: flex-start !important; flex-wrap: wrap !important; gap: 10px !important; padding: 12px !important; }
        .inclura-messages-subtitle { display: none !important; }
      }
    `}</style>

    <aside
      className={`inclura-messages-sidebar${selectedChat ? " inclura-chat-open" : ""}`}
      style={{
        width: "340px",
        minWidth: "280px",
        maxWidth: "38%",
        background: "#0b1224",
        borderRight:
          "1px solid #1e293b",
        overflow: "auto",
        boxSizing: "border-box",
      }}
    >

      {loadingChats ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: "32px 20px",
            color: "#94a3b8",
            textAlign:
              "center",
          }}
        >
          {t(
            "messages.loadingConversations",
            {
              defaultValue:
                "Loading conversations...",
            }
          )}
        </div>
      ) : (
        <ChatList
          chats={chats}
          currentUserId={currentUser?.uid}
          selectedChat={
            selectedChat
          }
          setSelectedChat={
            setSelectedChat
          }
        />
      )}

    </aside>


    {/* =================================================
        Chat Area
    ================================================= */}

    <main
      className={`inclura-messages-chat${selectedChat ? " inclura-chat-open" : " inclura-chat-closed"}`}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        background:
          "#020617",
        position:
          "relative",
      }}
    >

      {selectedChat ? (
        <div
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: "flex",
          }}
        >
          <ChatWindow
            selectedChat={selectedChat}
            messages={messages}
            onBack={() => setSelectedChat(null)}
          />
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems:
              "center",
            justifyContent:
              "center",
            padding: "32px",
            boxSizing:
              "border-box",
          }}
        >

          <div
            style={{
              width: "100%",
              maxWidth: "560px",
              background:
                "#0f172a",
              border:
                "1px solid #1e293b",
              borderRadius:
                "24px",
              padding: "40px 32px",
              textAlign:
                "center",
              boxSizing:
                "border-box",
            }}
          >

            <div
              style={{
                fontSize: "52px",
                marginBottom:
                  "16px",
              }}
            >
              💬
            </div>

            <h2
              style={{
                margin:
                  "0 0 10px",
                fontSize:
                  "24px",
              }}
            >
              {t(
                "messages.yourMessages",
                {
                  defaultValue:
                    "Your Messages",
                }
              )}
            </h2>

            <p
              style={{
                margin:
                  "0 auto 24px",
                maxWidth:
                  "440px",
                color:
                  "#94a3b8",
                lineHeight:
                  "1.6",
              }}
            >
              {t(
                "messages.selectConversation",
                {
                  defaultValue:
                    "Select a conversation to start messaging, or start a new conversation with a mentor, friend, creator, organization or another Inclura user.",
                }
              )}
            </p>

            <button
              type="button"
              onClick={
                openNewConversation
              }
              style={{
                border: "none",
                borderRadius:
                  "14px",
                padding:
                  "12px 18px",
                minHeight:
                  "44px",
                boxSizing:
                  "border-box",
                background:
                  "#38bdf8",
                color:
                  "#020617",
                fontWeight:
                  "800",
                cursor:
                  "pointer",
              }}
            >
              ✏️{" "}
              {t(
                "messages.startNewConversation",
                {
                  defaultValue:
                    "Start New Conversation",
                }
              )}
            </button>

          </div>

        </div>
      )}

      {loadingMessages &&
        selectedChat && (
          <div
            role="status"
            aria-live="polite"
            style={{
              position:
                "absolute",
              top: "14px",
              right: "18px",
              padding:
                "7px 12px",
              borderRadius:
                "999px",
              background:
                "#1e293b",
              color:
                "#cbd5e1",
              fontSize:
                "12px",
              zIndex: 10,
            }}
          >
            {t(
              "messages.loadingMessages",
              {
                defaultValue:
                  "Loading messages...",
              }
            )}
          </div>
        )}

    </main>

  </div>


  {/* =================================================
      New Conversation Modal
  ================================================= */}

  {showNewConversation && (
    <div
      ref={newConversationDialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-conversation-title"
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setShowNewConversation(false);
        }
      }}
      style={{
        position:
          "fixed",
        inset: 0,
        zIndex: 1000,
        background:
          "rgba(2, 6, 23, 0.82)",
        display: "flex",
        alignItems:
          "center",
        justifyContent:
          "center",
        padding: "20px",
        boxSizing:
          "border-box",
      }}
    >

      <div
        style={{
          width: "100%",
          maxWidth: "520px",
          maxHeight:
            "85vh",
          display: "flex",
          flexDirection:
            "column",
          background:
            "#0f172a",
          border:
            "1px solid #334155",
          borderRadius:
            "24px",
          overflow:
            "hidden",
          boxShadow:
            "0 24px 80px rgba(0,0,0,0.5)",
        }}
      >

        {/* Modal Header */}

        <div
          style={{
            display:
              "flex",
            alignItems:
              "center",
            justifyContent:
              "space-between",
            gap: "12px",
            padding:
              "20px",
            borderBottom:
              "1px solid #1e293b",
          }}
        >

          <div>
            <h2
              id="new-conversation-title"
              style={{
                margin: 0,
                fontSize:
                  "20px",
              }}
            >
              {t(
                "messages.newConversation",
                {
                  defaultValue:
                    "New Conversation",
                }
              )}
            </h2>

            <p
              style={{
                margin:
                  "5px 0 0",
                color:
                  "#94a3b8",
                fontSize:
                  "13px",
              }}
            >
              {t(
                "messages.findUser",
                {
                  defaultValue:
                    "Find a mentor or another Inclura user.",
                }
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              setShowNewConversation(
                false
              )
            }
            aria-label={t(
              "messages.closeNewConversation",
              {
                defaultValue:
                  "Close new conversation",
              }
            )}
            style={{
              width: "44px",
              height: "44px",
              borderRadius:
                "50%",
              border:
                "1px solid #334155",
              background:
                "#1e293b",
              color:
                "white",
              cursor:
                "pointer",
              fontSize:
                "18px",
            }}
          >
            ×
          </button>

        </div>


        {/* Search */}

        <div
          style={{
            padding:
              "16px 20px",
            borderBottom:
              "1px solid #1e293b",
          }}
        >

          <input
            type="search"
            value={
              userSearch
            }
            onChange={(event) =>
              setUserSearch(
                event.target.value
              )
            }
            placeholder={t(
              "messages.searchUsersPlaceholder",
              {
                defaultValue:
                  "Search name, username, email or role...",
              }
            )}
            aria-label={t(
              "messages.searchUsers",
              {
                defaultValue:
                  "Search users",
              }
            )}
            autoFocus
            style={{
              width:
                "100%",
              boxSizing:
                "border-box",
              padding:
                "13px 15px",
              borderRadius:
                "14px",
              border:
                "1px solid #334155",
              background:
                "#1e293b",
              color:
                "white",
              outline:
                "none",
              fontSize:
                "14px",
            }}
          />

        </div>


        {/* User Results */}

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY:
              "auto",
            padding:
              "8px",
          }}
        >

          {loadingUsers ? (
            <div
              role="status"
              aria-live="polite"
              style={{
                padding:
                  "30px 20px",
                textAlign:
                  "center",
                color:
                  "#94a3b8",
              }}
            >
              {t(
                "messages.findingUsers",
                {
                  defaultValue:
                    "Finding Inclura users...",
                }
              )}
            </div>
          ) : filteredUsers.length ===
            0 ? (
            <div
              role="status"
              aria-live="polite"
              style={{
                padding:
                  "30px 20px",
                textAlign:
                  "center",
                color:
                  "#94a3b8",
              }}
            >
              {t(
                "messages.noUsersFound",
                {
                  defaultValue:
                    "No users found.",
                }
              )}
            </div>
          ) : (
            filteredUsers.map(
              (user) => (
                <button
                  key={
                    user.id
                  }
                  type="button"
                  onClick={() =>
                    startConversation(
                      user
                    )
                  }
                  disabled={
                    creatingChat
                  }
                  style={{
                    width:
                      "100%",
                    display:
                      "flex",
                    alignItems:
                      "center",
                    gap:
                      "13px",
                    padding:
                      "14px 12px",
                    minHeight:
                      "44px",
                    boxSizing:
                      "border-box",
                    marginBottom:
                      "4px",
                    border:
                      "none",
                    borderRadius:
                      "14px",
                    background:
                      "transparent",
                    color:
                      "white",
                    textAlign:
                      "left",
                    cursor:
                      creatingChat
                        ? "wait"
                        : "pointer",
                  }}
                >

                  {user.photoURL ? (
                    <img
                      src={
                        user.photoURL
                      }
                      alt=""
                      style={{
                        width:
                          "46px",
                        height:
                          "46px",
                        borderRadius:
                          "50%",
                        objectFit:
                          "cover",
                        background:
                          "#1e293b",
                      }}
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      style={{
                        width:
                          "46px",
                        height:
                          "46px",
                        borderRadius:
                          "50%",
                        background:
                          "#1e3a5f",
                        display:
                          "flex",
                        alignItems:
                          "center",
                        justifyContent:
                          "center",
                        fontSize:
                          "20px",
                        flexShrink:
                          0,
                      }}
                    >
                      👤
                    </div>
                  )}

                  <div
                    style={{
                      minWidth:
                        0,
                      flex: 1,
                    }}
                  >

                    <div
                      style={{
                        fontWeight:
                          "750",
                        fontSize:
                          "15px",
                      }}
                    >
                      {
                        userDisplayNames[
                          user.id
                        ]
                      }
                    </div>

                    {user.username && (
                      <div
                        style={{
                          marginTop:
                            "2px",
                          color:
                            "#94a3b8",
                          fontSize:
                            "12px",
                        }}
                      >
                        @
                        {
                          user.username
                        }
                      </div>
                    )}

                    {user.role && (
                      <div
                        style={{
                          marginTop:
                            "3px",
                          color:
                            "#38bdf8",
                          fontSize:
                            "12px",
                          textTransform:
                            "capitalize",
                        }}
                      >
                        {user.role}
                      </div>
                    )}

                  </div>

                  {user.isVerified && (
                    <span
                      title={t(
                        "messages.verified",
                        {
                          defaultValue:
                            "Verified",
                        }
                      )}
                      aria-label={t(
                        "messages.verified",
                        {
                          defaultValue:
                            "Verified",
                        }
                      )}
                    >
                      ✅
                    </span>
                  )}

                </button>
              )
            )
          )}

        </div>


        {/* Modal Footer */}

        <div
          style={{
            padding:
              "14px 20px",
            borderTop:
              "1px solid #1e293b",
            color:
              "#64748b",
            fontSize:
              "12px",
          }}
        >
          🔒{" "}
          {t(
            "messages.securityNotice",
            {
              defaultValue:
                "Conversations remain within Inclura's messaging system.",
            }
          )}
        </div>

      </div>

    </div>
  )}

</div>

);
}

export default Messages;
