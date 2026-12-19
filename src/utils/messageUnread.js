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

export function getConversationUnreadCount(chat, userId) {
  if (!chat || !userId) {
    return 0;
  }

  const incoming = Number(chat.incomingSeq?.[userId]) || 0;
  const read = Number(chat.readSeq?.[userId]) || 0;
  const legacy = Number(chat.legacyUnreadCount?.[userId]) || 0;

  return Math.max(0, legacy + incoming - read);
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