import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebaseCore";

export function useUnreadMessageCount(userId) {
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!userId) {
      setUnreadCount(0);
      return undefined;
    }

    const chatsRef = collection(db, "chats");
    const chatsQuery = query(
      chatsRef,
      where("participants", "array-contains", userId)
    );

    const unsubscribe = onSnapshot(chatsQuery, (snapshot) => {
      let nextCount = 0;

      snapshot.forEach((chatDoc) => {
        const data = chatDoc.data() || {};
        const incomingSeq = data.incomingSeq?.[userId];
        const readSeq = data.readSeq?.[userId];
        const incoming = Number.isFinite(incomingSeq) ? incomingSeq : 0;
        const read = Number.isFinite(readSeq) ? readSeq : 0;
        nextCount += Math.max(0, incoming - read);
      });

      setUnreadCount(nextCount);
    });

    return () => unsubscribe();
  }, [userId]);

  return unreadCount;
}
