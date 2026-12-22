export const LEGACY_REFRESH_PAGE_SIZE = 500;

function toMillis(value) {
  if (!value) {
    return 0;
  }

  if (typeof value.toMillis === "function") {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  return Number(value) || 0;
}

function matchesLegacyBoundary(message, boundaryAt, boundaryIds) {
  if (!boundaryAt) {
    return true;
  }

  const boundaryMillis = toMillis(boundaryAt);
  const messageMillis = toMillis(message.createdAt);

  if (messageMillis < boundaryMillis) {
    return false;
  }

  if (
    messageMillis === boundaryMillis &&
    boundaryIds.has(message.id)
  ) {
    return false;
  }

  return true;
}

function normalizeBoundaryIds(ids) {
  return Array.isArray(ids) ? [...ids].sort() : [];
}

export function areLegacyTimestampsEqual(first, second) {
  if (first === second) {
    return true;
  }

  if (!first || !second) {
    return false;
  }

  if (typeof first.isEqual === "function") {
    return first.isEqual(second);
  }

  if (
    typeof first.seconds === "number" &&
    typeof second.seconds === "number"
  ) {
    return (
      first.seconds === second.seconds &&
      (first.nanoseconds || 0) ===
        (second.nanoseconds || 0)
    );
  }

  return toMillis(first) === toMillis(second);
}

export function areLegacyBoundaryIdsEqual(first, second) {
  const firstIds = normalizeBoundaryIds(first);
  const secondIds = normalizeBoundaryIds(second);

  return (
    firstIds.length === secondIds.length &&
    firstIds.every(
      (id, index) => id === secondIds[index]
    )
  );
}

export function getNextLegacyRefreshVersion(chatData, userId) {
  const currentVersion =
    Number(
      chatData?.legacyRefreshVersion?.[
        userId
      ]
    ) || 0;

  return currentVersion + 1;
}

export function isLegacyRefreshCurrent(
  chatData,
  {
    userId,
    expectedVersion,
    expectedBoundaryAt,
    expectedBoundaryIds,
  }
) {
  if (!chatData || !userId) {
    return false;
  }

  const currentVersion =
    Number(
      chatData.legacyRefreshVersion?.[
        userId
      ]
    ) || 0;

  if (currentVersion !== expectedVersion) {
    return false;
  }

  const currentBoundaryAt =
    chatData.legacyReadAt?.[userId] || null;

  const currentBoundaryIds =
    chatData.legacyReadIds?.[userId] || [];

  return (
    areLegacyTimestampsEqual(
      currentBoundaryAt,
      expectedBoundaryAt
    ) &&
    areLegacyBoundaryIdsEqual(
      currentBoundaryIds,
      expectedBoundaryIds
    )
  );
}

export function getMaxIncomingRecipientSeq(messages, userId) {
  if (!Array.isArray(messages)) {
    return 0;
  }

  let maxSeq = 0;

  for (const message of messages) {
    if (
      !message ||
      message.senderId === userId ||
      typeof message.recipientSeq !== "number"
    ) {
      continue;
    }

    if (message.recipientSeq > maxSeq) {
      maxSeq = message.recipientSeq;
    }
  }

  return maxSeq;
}

export function shouldReusePendingSend(pending, chatId, messageText) {
  return Boolean(
    pending &&
      pending.chatId === chatId &&
      pending.text === messageText &&
      pending.messageRef
  );
}

export async function getAttachmentContentFingerprint(attachment) {
  const subtle = globalThis.crypto?.subtle;

  if (!subtle || typeof subtle.digest !== "function") {
    throw new Error("Attachment content hashing is not supported.");
  }

  let content;

  if (typeof attachment?.arrayBuffer === "function") {
    content = await attachment.arrayBuffer();
  } else if (attachment instanceof ArrayBuffer) {
    content = attachment;
  } else {
    throw new Error("Attachment content is required for send identity.");
  }

  const digest = await subtle.digest("SHA-256", content);
  let fingerprint = "";

  for (const byte of new Uint8Array(digest)) {
    fingerprint += byte.toString(16).padStart(2, "0");
  }

  return fingerprint;
}

export function buildMessageSendIdentity({
  chatId,
  messageType = "text",
  text = "",
  fileName = "",
  fileType = "",
  fileSize = 0,
  lastModified = 0,
  contentFingerprint = "",
} = {}) {
  if (!chatId) {
    return null;
  }

  const normalizedType = messageType || "text";

  if (normalizedType === "text") {
    const normalizedText = String(text ?? "");

    return {
      key: [chatId, "text", normalizedText].join("\u0000"),
      chatId,
      messageType: "text",
      text: normalizedText,
      attachment: null,
    };
  }

  const attachment = {
    contentFingerprint: String(contentFingerprint ?? ""),
    fileName: String(fileName ?? ""),
    fileType: String(fileType ?? ""),
    fileSize: Number(fileSize) || 0,
    lastModified: Number(lastModified) || 0,
  };

  if (!attachment.contentFingerprint) {
    throw new Error("Attachment content fingerprint is required.");
  }

  return {
    key: [
      chatId,
      normalizedType,
      attachment.contentFingerprint,
      attachment.fileName,
      attachment.fileType,
      attachment.fileSize,
      attachment.lastModified,
    ].join("\u0000"),
    chatId,
    messageType: normalizedType,
    text: "",
    attachment,
  };
}

export function shouldReusePendingSendIdentity(pending, identity) {
  return Boolean(
    pending &&
      identity &&
      pending.key &&
      pending.key === identity.key &&
      pending.messageRef
  );
}

export async function applyChatMessageSendTransaction({
  transaction,
  chatRef,
  messageRef,
  messageData,
  senderId,
  createdAt,
  updatedAt,
}) {
  if (!transaction || !chatRef || !messageRef || !senderId) {
    throw new Error("Invalid message send transaction.");
  }

  const chatSnapshot = await transaction.get(chatRef);

  if (!chatSnapshot.exists()) {
    throw new Error("Conversation not found.");
  }

  const messageSnapshot = await transaction.get(messageRef);

  // A retry of the same logical send must not create a second message or increment the sequence again.
  if (messageSnapshot.exists()) {
    return {
      committed: false,
      duplicate: true,
    };
  }

  const chatData = chatSnapshot.data() || {};
  const participants = Array.isArray(chatData.participants)
    ? chatData.participants
    : [];
  const recipientId = participants.find(
    (participantId) => participantId !== senderId
  );

  if (!recipientId) {
    throw new Error("Conversation recipient not found.");
  }

  const currentSequence =
    Number(chatData.incomingSeq?.[recipientId]) || 0;
  const nextSequence = currentSequence + 1;

  transaction.set(messageRef, {
    ...messageData,
    senderId,
    createdAt,
    status: "sent",
    readBy: [senderId],
    recipientSeq: nextSequence,
  });

  transaction.update(chatRef, {
    incomingSeq: {
      ...(chatData.incomingSeq || {}),
      [recipientId]: nextSequence,
    },
    lastMessageId: messageRef.id,
    lastSenderId: senderId,
    updatedAt,
  });

  return {
    committed: true,
    duplicate: false,
    recipientId,
    recipientSeq: nextSequence,
  };
}

export function createReadOperationCoordinator() {
  const conversations = new Map();

  function getOrCreateConversation(chatId) {
    let state = conversations.get(chatId);

    if (!state) {
      state = {
        inFlight: false,
        pending: null,
        done: false,
        lastBoundary: 0,
        attempt: 0,
      };
      conversations.set(chatId, state);
    }

    return state;
  }

  function isCurrentAttempt(chatId, state, attempt) {
    return (
      conversations.get(chatId) === state &&
      state.attempt === attempt
    );
  }

  async function startRequest(state, request) {
    const attempt = state.attempt;
    const { chatId, messages, boundary, performRead } = request;

    state.inFlight = true;
    state.done = true;

    try {
      await performRead(chatId, messages, boundary);

      if (!isCurrentAttempt(chatId, state, attempt)) {
        return;
      }

      state.lastBoundary = Math.max(state.lastBoundary, boundary);
    } catch (error) {
      if (!isCurrentAttempt(chatId, state, attempt)) {
        return;
      }

      // Allow a later snapshot or retry to attempt the read again.
      state.done = false;
    } finally {
      if (!isCurrentAttempt(chatId, state, attempt)) {
        return;
      }

      state.inFlight = false;

      const pending = state.pending;
      state.pending = null;

      if (
        pending &&
        (!state.done || pending.boundary > state.lastBoundary)
      ) {
        await startRequest(state, pending);
      }
    }
  }

  function requestRead({
    chatId,
    messages,
    userId,
    performRead,
  }) {
    if (!chatId || typeof performRead !== "function") {
      return undefined;
    }

    const request = {
      chatId,
      messages,
      boundary: getMaxIncomingRecipientSeq(messages, userId),
      performRead,
    };
    const state = getOrCreateConversation(chatId);

    if (state.inFlight) {
      const existingPending = state.pending;

      state.pending = existingPending
        ? {
            ...request,
            boundary: Math.max(
              existingPending.boundary,
              request.boundary
            ),
          }
        : request;

      return undefined;
    }

    // Nothing new to mark as read.
    if (state.done && request.boundary <= state.lastBoundary) {
      return undefined;
    }

    return startRequest(state, request);
  }

  function cancelConversation(chatId) {
    const state = conversations.get(chatId);

    if (!state) {
      return;
    }

    // Invalidate stale callbacks from this conversation without locking it.
    state.attempt += 1;
    state.inFlight = false;
    state.pending = null;
    state.done = false;
    state.lastBoundary = 0;
  }

  function reset() {
    for (const state of conversations.values()) {
      state.attempt += 1;
    }

    conversations.clear();
  }

  function getState(chatId) {
    const state = conversations.get(chatId);

    if (!state) {
      return {
        inFlight: false,
        pending: null,
        done: false,
        lastBoundary: 0,
      };
    }

    return {
      inFlight: state.inFlight,
      pending: state.pending ? { ...state.pending } : null,
      done: state.done,
      lastBoundary: state.lastBoundary,
    };
  }

  return {
    requestRead,
    cancelConversation,
    reset,
    getState,
  };
}

export function getConversationUnreadCount(chat, userId) {
  if (!chat || !userId) {
    return 0;
  }

  const incoming = Number(chat.incomingSeq?.[userId]) || 0;
  const read = Number(chat.readSeq?.[userId]) || 0;
  const legacy = Number(chat.legacyUnreadCount?.[userId]) || 0;

  return Math.max(0, legacy + incoming - read);
}

export function getTotalUnreadCount(chats, userId) {
  if (!Array.isArray(chats) || !userId) {
    return 0;
  }

  return chats.reduce(
    (total, chat) =>
      total + getConversationUnreadCount(chat, userId),
    0
  );
}

export function countLegacyUnreadMessages(messages, userId, options = {}) {
  if (!Array.isArray(messages) || !userId) {
    return 0;
  }

  const boundaryIds = new Set(
    Array.isArray(options.boundaryIds)
      ? options.boundaryIds
      : []
  );

  return messages.filter((message) => {
    if (!message || message.senderId === userId) {
      return false;
    }

    // New messages use recipientSeq and are not legacy unread messages.
    if (message.recipientSeq != null) {
      return false;
    }

    if (
      !matchesLegacyBoundary(
        message,
        options.boundaryAt,
        boundaryIds
      )
    ) {
      return false;
    }

    const readBy = Array.isArray(message.readBy)
      ? message.readBy
      : [];

    const isRead =
      readBy.includes(userId) ||
      message.status === "read";

    return !isRead;
  }).length;
}

export function countLegacyUnreadFromQueryResults(
  documents,
  userId,
  options = {}
) {
  if (!Array.isArray(documents)) {
    return {
      complete: false,
      unreadCount: null,
      documentsRead: 0,
    };
  }

  return {
    complete: true,
    unreadCount: countLegacyUnreadMessages(
      documents,
      userId,
      options
    ),
    documentsRead: documents.length,
  };
}

export function hasUnseenMessageIds(documents, seenIds) {
  if (!Array.isArray(documents) || !(seenIds instanceof Set)) {
    return true;
  }

  return documents.some((message) => {
    if (!message || message.id == null) {
      return true;
    }

    return !seenIds.has(message.id);
  });
}

// If the bounded query returned its full limit, more messages may exist.
// Treat that as a possible late arrival so the caller retries safely.
export function hasUnseenMessageIdsOrTruncated(
  documents,
  seenIds,
  limit
) {
  if (!Array.isArray(documents) || !(seenIds instanceof Set)) {
    return true;
  }

  if (Number.isFinite(limit) && documents.length >= limit) {
    return true;
  }

  return hasUnseenMessageIds(documents, seenIds);
}

export function shouldRefreshLegacyChat(
  chat,
  userId,
  { force = false } = {}
) {
  if (!chat || !userId) {
    return false;
  }

  if (
    !Array.isArray(chat.participants) ||
    !chat.participants.includes(userId)
  ) {
    return false;
  }

  const otherParticipant = chat.participants.find(
    (participantId) => participantId !== userId
  );

  if (!otherParticipant) {
    return false;
  }

  if (!force && chat.lastSenderId !== otherParticipant) {
    return false;
  }

  // Without a stored boundary, keep the current unread count and avoid a full-history read.
  return Boolean(chat.legacyReadAt?.[userId]);
}

export function buildLegacyRefreshCommitUpdates({
  userId,
  startedAt,
  unreadCount,
  currentUnreadCount,
}) {
  if (
    !userId ||
    !startedAt ||
    !Number.isInteger(unreadCount) ||
    unreadCount < 0
  ) {
    return null;
  }

  const updates = {
    // Use the refresh start time, not the commit time. A message that arrives
    // after the late check but before commit must still be seen by reconciliation.
    [`legacyRefreshCompletedAt.${userId}`]: startedAt,
  };

  if (currentUnreadCount !== unreadCount) {
    updates[`legacyUnreadCount.${userId}`] = unreadCount;
  }

  return updates;
}

export function getLegacyReadMarker(messages) {
  if (!Array.isArray(messages)) {
    return { boundaryAt: null, boundaryIds: [] };
  }

  let boundaryAt = null;
  const boundaryIds = [];

  for (const message of messages) {
    if (!message || message.id == null || !message.createdAt) {
      continue;
    }

    const messageMillis = toMillis(message.createdAt);
    const boundaryMillis = boundaryAt
      ? toMillis(boundaryAt)
      : 0;

    if (!boundaryAt || messageMillis > boundaryMillis) {
      boundaryAt = message.createdAt;
      boundaryIds.length = 0;
      boundaryIds.push(message.id);
    } else if (messageMillis === boundaryMillis) {
      boundaryIds.push(message.id);
    }
  }

  return { boundaryAt, boundaryIds };
}

export async function paginateLegacyUnreadMessages({
  fetchPage,
  fetchTail = null,
  shouldContinue = null,
  userId,
  boundaryAt,
  boundaryIds = [],
  pageSize = LEGACY_REFRESH_PAGE_SIZE,
}) {
  let cursor = null;
  let unreadCount = 0;
  let documentsRead = 0;
  let pagesRead = 0;
  const seenIds = new Set();

  while (true) {
    if (shouldContinue && !shouldContinue()) {
      return {
        complete: false,
        cancelled: true,
        unreadCount: null,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    const page = await fetchPage(cursor, pageSize);

    if (shouldContinue && !shouldContinue()) {
      return {
        complete: false,
        cancelled: true,
        unreadCount: null,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    if (!page || !Array.isArray(page.docs)) {
      return {
        complete: false,
        unreadCount: null,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    pagesRead += 1;
    for (const doc of page.docs) {
      if (doc && doc.id != null) {
        seenIds.add(doc.id);
      }
    }

    const pageResult =
      countLegacyUnreadFromQueryResults(
        page.docs,
        userId,
        {
          boundaryAt,
          boundaryIds,
        }
      );

    if (!pageResult.complete) {
      return {
        complete: false,
        unreadCount: null,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    unreadCount += pageResult.unreadCount;
    documentsRead += pageResult.documentsRead;

    if (page.docs.length === 0) {
      return {
        complete: true,
        unreadCount,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    if (page.docs.length < pageSize) {
      if (shouldContinue && !shouldContinue()) {
        return {
          complete: false,
          cancelled: true,
          unreadCount: null,
          documentsRead,
          pagesRead,
          seenIds,
        };
      }

      if (!fetchTail) {
        return {
          complete: true,
          unreadCount,
          documentsRead,
          pagesRead,
          seenIds,
        };
      }

      const tail = await fetchTail(page.nextCursor);

      if (!tail || !Array.isArray(tail.docs)) {
        return {
          complete: false,
          unreadCount: null,
          documentsRead,
          pagesRead,
          seenIds,
        };
      }

      if (tail.docs.length === 0) {
        return {
          complete: true,
          unreadCount,
          documentsRead,
          pagesRead,
          seenIds,
        };
      }

      if (!page.nextCursor) {
        return {
          complete: false,
          unreadCount: null,
          documentsRead,
          pagesRead,
          seenIds,
        };
      }

      cursor = page.nextCursor;
      continue;
    }

    if (!page.nextCursor) {
      return {
        complete: true,
        unreadCount,
        documentsRead,
        pagesRead,
        seenIds,
      };
    }

    cursor = page.nextCursor;
  }
}