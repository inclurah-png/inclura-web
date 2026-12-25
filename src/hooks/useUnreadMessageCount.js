import { useEffect, useState } from "react";
import {
  collection,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

import { db } from "../firebase.js";
import { getTotalUnreadCount } from "../utils/messageUnread.js";

function normalizeError(error) {
  if (error instanceof Error) return error;
  return new Error(String(error || "Unable to read unread message counts."));
}

function useUnreadMessageCount(userIdValue = null) {
  const userId = userIdValue || null;
  const [state, setState] = useState(() => ({
    userId,
    unreadMessageCount: 0,
    loading: Boolean(userId),
    error: null,
  }));

  useEffect(() => {
    if (!userId) {
      setState({
        userId: null,
        unreadMessageCount: 0,
        loading: false,
        error: null,
      });
      return undefined;
    }

    let active = true;
    let unsubscribe = () => {};
    let subscribed = false;

    setState({
      userId,
      unreadMessageCount: 0,
      loading: true,
      error: null,
    });

    const handleError = (error) => {
      if (!active) return;
      console.error(
        "Inclura Unread Message Count Error:",
        error
      );
      setState({
        userId,
        unreadMessageCount: 0,
        loading: false,
        error: normalizeError(error),
      });
    };

    try {
      const chatsQuery = query(
        collection(db, "chats"),
        where("participants", "array-contains", userId)
      );

      unsubscribe = onSnapshot(
        chatsQuery,
        (snapshot) => {
          if (!active) return;
          const chats = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          }));

          setState({
            userId,
            unreadMessageCount: getTotalUnreadCount(chats, userId),
            loading: false,
            error: null,
          });
        },
        handleError
      );
      subscribed = true;
    } catch (error) {
      handleError(error);
    }

    return () => {
      active = false;
      if (subscribed && typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, [userId]);

  // Do not show the previous user's count while the new subscription starts.
  if (state.userId !== userId) {
    return {
      unreadMessageCount: 0,
      loading: Boolean(userId),
      error: null,
    };
  }

  return {
    unreadMessageCount: state.unreadMessageCount,
    loading: state.loading,
    error: state.error,
  };
}

export default useUnreadMessageCount;
