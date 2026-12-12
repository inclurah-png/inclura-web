import express from "express";
import { firestore } from "../config/firebaseAdmin.js";
import { requireFirebaseUser, requireRegisteredFirebaseUser } from "../middleware/firebaseAuth.js";

const router = express.Router();
const MAX_FOLLOWING_IDS = 1000;
const MAX_MUTUAL_CANDIDATES = 12;

router.get("/suggestions/mutual", requireFirebaseUser, requireRegisteredFirebaseUser, async (req, res) => {
  try {
    const uid = req.user.uid;
    const database = firestore();
    const ownSnapshot = await database.collection("users").doc(uid).get();
    if (!ownSnapshot.exists) {
      return res.status(200).json({ success: true, candidates: [] });
    }

    const following = Array.isArray(ownSnapshot.data()?.following)
      ? [...new Set(ownSnapshot.data().following.filter((id) =>
          typeof id === "string" && id && id !== uid
        ))].slice(0, MAX_FOLLOWING_IDS)
      : [];

    if (following.length === 0) {
      return res.status(200).json({ success: true, candidates: [] });
    }

    // Find members who follow at least one person the current member follows.
    // Firestore array-contains-any supports up to 30 values; the bounded query
    // runs only on the trusted server and never exposes private following lists.
    const sharedConnectionIds = following.slice(0, 30);
    const candidatesSnapshot = await database.collection("users")
      .where("following", "array-contains-any", sharedConnectionIds)
      .limit(100)
      .get();

    const ownFollowingSet = new Set(following);
    const candidateDocs = candidatesSnapshot.docs.filter((document) =>
      document.id !== uid && !ownFollowingSet.has(document.id)
    );
    if (candidateDocs.length === 0) {
      return res.status(200).json({ success: true, candidates: [] });
    }

    const directoryRefs = candidateDocs.map((document) =>
      database.collection("memberDirectory").doc(document.id)
    );
    const directorySnapshots = await database.getAll(...directoryRefs);

    const candidates = directorySnapshots
      .map((snapshot, index) => {
        if (!snapshot.exists) return null;
        const data = snapshot.data() || {};
        if (data.discoverable !== true) return null;
        const name = typeof data.fullName === "string" && data.fullName.trim()
          ? data.fullName.trim()
          : typeof data.name === "string" ? data.name.trim() : "";
        if (!name || ["user", "member", "inclura user", "inclura member", "friend"].includes(name.toLowerCase())) {
          return null;
        }
        const candidateFollowing = Array.isArray(candidateDocs[index].data()?.following)
          ? candidateDocs[index].data().following
          : [];
        const mutualCount = new Set(candidateFollowing.filter((id) => ownFollowingSet.has(id))).size;
        if (mutualCount < 1) return null;
        return {
          uid: snapshot.id,
          name,
          photoURL: typeof data.photoURL === "string" ? data.photoURL : "",
          accountType: typeof data.accountType === "string" ? data.accountType : "",
          category: typeof data.category === "string" ? data.category : "",
          mutualCount,
          relationship: "mutual",
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.mutualCount - a.mutualCount || a.uid.localeCompare(b.uid))
      .slice(0, MAX_MUTUAL_CANDIDATES);

    return res.status(200).json({ success: true, candidates });
  } catch (error) {
    console.error("Mutual connection suggestions failed:", error);
    return res.status(500).json({
      success: false,
      message: "Mutual connection suggestions are temporarily unavailable.",
    });
  }
});

export default router;
