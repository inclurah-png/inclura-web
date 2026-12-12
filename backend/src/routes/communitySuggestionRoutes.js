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

    // A candidate must follow the current member and also be followed by
    // the current member. This query stays on the trusted server; private
    // users/{uid} documents and following arrays are never sent to clients.
    const followersSnapshot = await database.collection("users")
      .where("following", "array-contains", uid)
      .limit(100)
      .get();

    const followingSet = new Set(following);
    const mutualIds = followersSnapshot.docs
      .map((document) => document.id)
      .filter((candidateUid) => candidateUid !== uid && followingSet.has(candidateUid));

    if (mutualIds.length === 0) {
      return res.status(200).json({ success: true, candidates: [] });
    }

    const directoryRefs = mutualIds.map((candidateUid) =>
      database.collection("memberDirectory").doc(candidateUid)
    );
    const directorySnapshots = await database.getAll(...directoryRefs);

    const candidates = directorySnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => {
        const data = snapshot.data() || {};
        if (data.discoverable !== true) return null;
        const name = typeof data.fullName === "string" && data.fullName.trim()
          ? data.fullName.trim()
          : typeof data.name === "string" ? data.name.trim() : "";
        if (!name || ["user", "member", "inclura user", "inclura member", "friend"].includes(name.toLowerCase())) {
          return null;
        }
        return {
          uid: snapshot.id,
          name,
          photoURL: typeof data.photoURL === "string" ? data.photoURL : "",
          accountType: typeof data.accountType === "string" ? data.accountType : "",
          category: typeof data.category === "string" ? data.category : "",
          relationship: "mutual",
        };
      })
      .filter(Boolean)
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
