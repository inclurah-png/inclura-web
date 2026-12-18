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

export async function paginateLegacyUnreadMessages({
  fetchPage,
  fetchTail = null,
  userId,
  boundaryAt,
  boundaryIds = [],
  pageSize = LEGACY_REFRESH_PAGE_SIZE,
}) {
  let cursor = null;
  let unreadCount = 0;
  let documentsRead = 0;
  let pagesRead = 0;

  while (true) {
    const page = await fetchPage(cursor, pageSize);

    if (!page || !Array.isArray(page.docs)) {
      return {
        complete: false,
        unreadCount: null,
        documentsRead,
        pagesRead,
      };
    }

    pagesRead += 1;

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
      };
    }

    if (page.docs.length < pageSize) {
      if (!fetchTail) {
        return {
          complete: true,
          unreadCount,
          documentsRead,
          pagesRead,
        };
      }

      const tail = await fetchTail(page.nextCursor);

      if (!tail || !Array.isArray(tail.docs)) {
        return {
          complete: false,
          unreadCount: null,
          documentsRead,
          pagesRead,
        };
      }

      if (tail.docs.length === 0) {
        return {
          complete: true,
          unreadCount,
          documentsRead,
          pagesRead,
        };
      }

      if (!page.nextCursor) {
        return {
          complete: false,
          unreadCount: null,
          documentsRead,
          pagesRead,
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
      };
    }

    cursor = page.nextCursor;
  }
}