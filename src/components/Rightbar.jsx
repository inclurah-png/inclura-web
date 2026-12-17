import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAuth } from "../context/AuthContext";
import FollowButton from "./FollowButton";
import Icon from "./Icon";

const IFSE_API_URL = import.meta.env.VITE_IFSE_API_URL || "https://inclura-ifse-backend.onrender.com";

function isUsableName(value) {
  if (typeof value !== "string") return false;
  const name = value.trim();
  return Boolean(name) && ![
    "inclura user",
    "inclura member",
    "user",
    "member",
    "friend",
  ].includes(name.toLowerCase());
}

const TRENDING_STOP_WORDS = new Set([
  "about", "after", "again", "also", "and", "are", "because", "been",
  "before", "being", "but", "can", "could", "did", "does", "doing",
  "for", "from", "had", "has", "have", "here", "how", "into", "its",
  "just", "more", "most", "not", "our", "out", "over", "please", "same",
  "some", "such", "than", "that", "the", "their", "them", "then",
  "there", "these", "they", "this", "those", "through", "too", "under",
  "very", "was", "were", "what", "when", "where", "which", "who",
  "will", "with", "would", "you", "your",
]);

function getPostTopics(post) {
  const topics = new Set();
  const text = typeof post.text === "string" ? post.text : "";
  const hashtags = text.match(/#[\p{L}\p{N}_]+/gu) || [];

  hashtags.forEach((tag) => {
    const normalized = tag.toLowerCase();
    if (normalized.length > 1) topics.add(normalized);
  });

  const category = typeof post.category === "string"
    ? post.category.trim()
    : "";

  if (category && category.toLowerCase() !== "general") {
    topics.add("#" + category.replace(/^#/, "").replace(/\s+/g, "").toLowerCase());
  }

  // Ordinary posts often have no hashtag or category. Extract meaningful
  // words as topic candidates so active conversations are still represented.
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  words.forEach((word) => {
    if (!TRENDING_STOP_WORDS.has(word)) topics.add("#" + word);
  });

  return [...topics];
}

// A bounded fallback keeps the panel working when legacy posts lack
// createdAt ordering or the ordered query fails.
async function loadRecentPostSummaries() {
  try {
    return await getDocs(query(
      collection(db, "posts"),
      orderBy("createdAt", "desc"),
      limit(100)
    ));
  } catch (orderedError) {
    console.warn("Community activity ordered query fallback:", orderedError);
    return getDocs(query(
      collection(db, "posts"),
      limit(100)
    ));
  }
}

function Rightbar() {
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const [posts, setPosts] = useState([]);
  const [following, setFollowing] = useState([]);
  const [members, setMembers] = useState([]);
  const [mutualMembers, setMutualMembers] = useState([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [membersLoading, setMembersLoading] = useState(true);
  const [postsError, setPostsError] = useState(false);
  const [membersError, setMembersError] = useState(false);
  const [currentProfile, setCurrentProfile] = useState({});
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;

    // Wait for Firebase to restore the session so the panels do not lock into
    // an empty state on a page refresh.
    if (authLoading) return undefined;

    if (!user) {
      setPosts([]);
      setMembers([]);
      setMutualMembers([]);
      setFollowing([]);
      setCurrentProfile({});
      setPostsError(false);
      setMembersError(false);
      setPostsLoading(false);
      setMembersLoading(false);
      return undefined;
    }

    setPostsLoading(true);
    setMembersLoading(true);
    setPostsError(false);
    setMembersError(false);

    // One bounded read per dataset avoids keeping three live Firestore
    // listeners mounted throughout the social feed.
    async function loadCommunityPanels() {
      const postsTask = loadRecentPostSummaries().then((snapshot) => {
        if (!active) return;
        setPosts(snapshot.docs.map((postDoc) => ({
          id: postDoc.id,
          ...postDoc.data(),
        })));
        setPostsError(false);
      }).catch((error) => {
        console.error("Community activity loading failed:", error);
        if (active) setPostsError(true);
      }).finally(() => {
        if (active) setPostsLoading(false);
      });

      const profileTask = getDoc(doc(db, "users", user.uid)).then((snapshot) => {
        if (!active) return {};
        const data = snapshot.exists() ? snapshot.data() : {};
        setCurrentProfile(data);
        setFollowing(Array.isArray(data.following) ? data.following : []);
        return data;
      }).catch((error) => {
        console.error("Following/profile loading failed:", error);
        return {};
      });

      // Start with 60 opted-in directory entries. If filtering out the current
      // member, existing follows and unusable names leaves fewer than three
      // suggestions, continue through at most two more bounded pages.
      const membersTask = profileTask.then(async (profile) => {
        const excluded = new Set([user.uid, ...(Array.isArray(profile.following) ? profile.following : [])]);
        const discovered = [];
        let pageCursor = null;
        for (let page = 0; page < 3; page += 1) {
          const directoryQuery = pageCursor
            ? query(collection(db, "memberDirectory"), where("discoverable", "==", true), startAfter(pageCursor), limit(60))
            : query(collection(db, "memberDirectory"), where("discoverable", "==", true), limit(60));
          const snapshot = await getDocs(directoryQuery);
          if (!active) return;
          snapshot.docs.forEach((memberDoc) => {
            const member = { uid: memberDoc.id, ...memberDoc.data() };
            const name = typeof member.fullName === "string" ? member.fullName.trim()
              : typeof member.name === "string" ? member.name.trim() : "";
            if (name && !excluded.has(member.uid) && isUsableName(name)) {
              discovered.push({ ...member, name });
            }
          });
          pageCursor = snapshot.docs[snapshot.docs.length - 1] || null;
          if (discovered.length >= 3 || snapshot.size < 60 || !pageCursor) break;
        }
        if (active) {
          setMembers(discovered);
          setMembersError(false);
        }
      }).catch((error) => {
        console.error("Member directory loading failed:", error);
        if (active) setMembersError(true);
      }).finally(() => {
        if (active) setMembersLoading(false);
      });

      const mutualTask = user.getIdToken().then((token) =>
        fetch(`${IFSE_API_URL}/api/community/suggestions/mutual`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).then(async (response) => {
        if (!response.ok) throw new Error(`Mutual suggestions request failed (${response.status})`);
        const payload = await response.json();
        if (active && payload.success && Array.isArray(payload.candidates)) {
          setMutualMembers(payload.candidates);
        }
      }).catch((error) => {
        // Keep ordinary opted-in discovery available if the mutual service is unavailable.
        console.warn("Mutual connection suggestions are unavailable:", error);
      });

      await Promise.all([postsTask, membersTask, profileTask, mutualTask]);
    }

    loadCommunityPanels();
    return () => {
      active = false;
    };
  }, [authLoading, user?.uid, reloadToken]);

  const trendingTopics = useMemo(() => {
    const counts = new Map();
    posts.forEach((post) => {
      getPostTopics(post).forEach((topic) => {
        counts.set(topic, (counts.get(topic) || 0) + 1);
      });
    });

    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([topic, count]) => ({ topic, count }));
  }, [posts]);

  const suggestedPeople = useMemo(() => {
    const currentUid = user?.uid || auth.currentUser?.uid;
    const excluded = new Set([currentUid, ...following]);
    const ownCategory = typeof currentProfile.category === "string"
      ? currentProfile.category.trim().toLowerCase()
      : "";

    // Mutual candidates come from the trusted IFSE endpoint. Ordinary
    // candidates remain limited to the opted-in public directory pool.
    const candidateMap = new Map();
    [...mutualMembers, ...members].forEach((member) => {
      if (!member?.uid || excluded.has(member.uid)) return;
      const prior = candidateMap.get(member.uid);
      candidateMap.set(member.uid, prior
        ? { ...prior, ...member, mutualCount: Math.max(prior.mutualCount || 0, member.mutualCount || 0) }
        : member);
    });

    const utcDay = new Date().toISOString().slice(0, 10);
    const dailyTieBreak = (uid) => {
      const value = `${currentUid || ""}:${utcDay}:${uid}`;
      let hash = 0;
      for (let index = 0; index < value.length; index += 1) {
        hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
      }
      return Math.abs(hash);
    };

    return [...candidateMap.values()]
      .filter((member) => {
        const name = member.name || member.fullName || "";
        return member.discoverable !== false && isUsableName(name);
      })
      .map((member) => {
        const category = typeof member.category === "string"
          ? member.category.trim().toLowerCase()
          : "";
        const sharedInterest = Boolean(ownCategory && category && ownCategory === category);
        return {
          uid: member.uid,
          name: member.name || member.fullName,
          photo: member.photoURL || "",
          role: member.accountType || member.category || "",
          score: (member.mutualCount ? 2000000 + member.mutualCount * 100000 : 0) +
            (sharedInterest ? 1000000 : 0) + dailyTieBreak(member.uid),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }, [members, mutualMembers, following, currentProfile, user?.uid]);

  const panel = {
    background: "#0f172a",
    padding: "20px",
    borderRadius: "20px",
    marginBottom: "16px",
    border: "1px solid #1e293b",
    color: "white",
  };

  const retryButton = (
    <button
      type="button"
      onClick={() => setReloadToken((value) => value + 1)}
      style={{ marginTop: "8px", minHeight: "40px", padding: "8px 14px", borderRadius: "10px", border: "1px solid #475569", background: "#1e293b", color: "#fff", cursor: "pointer" }}
    >
      {t("retry", { defaultValue: "Retry" })}
    </button>
  );

  return (
    <aside
      aria-label={t("communitySidebarLabel")}
      style={{
        width: "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: "0",
        marginBottom: "24px",
        background: "transparent",
      }}
    >
      <section aria-labelledby="trending-heading" style={panel}>
        <h3 id="trending-heading" style={{ marginTop: 0, marginBottom: "14px" }}>
          <Icon name="chart" size={19} /> <span>{t("communityTrending")}</span>
        </h3>
        {postsLoading ? (
          <p role="status">{t("loading")}</p>
        ) : postsError ? (
          <div>
            <p role="alert" style={mutedStyle}>{t("error")}</p>
            {retryButton}
          </div>
        ) : trendingTopics.length > 0 ? (
          <ul aria-label={t("communityTrending")} style={listStyle}>
            {trendingTopics.map(({ topic, count }) => (
              <li key={topic} style={listItemStyle}>
                <span>{topic}</span>
                <span style={countStyle}>{count}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p style={mutedStyle}>
            {t("noResults")}
          </p>
        )}
      </section>

      <section
        aria-labelledby="suggested-connections-heading"
        style={{ ...panel, marginBottom: 0 }}
      >
        <h3 id="suggested-connections-heading" style={{ marginTop: 0, marginBottom: "14px" }}>
          <Icon name="handshake" size={19} /> <span>{t("communitySuggestedConnections")}</span>
        </h3>
        {membersLoading ? (
          <p role="status">{t("loading")}</p>
        ) : membersError ? (
          <div>
            <p role="alert" style={mutedStyle}>{t("error")}</p>
            {retryButton}
          </div>
        ) : suggestedPeople.length > 0 ? (
          <ul aria-label={t("communitySuggestedConnections")} style={listStyle}>
            {suggestedPeople.map((person) => (
              <li key={person.uid} style={personStyle}>
                <Link
                  to={`/user/${person.uid}`}
                  style={profileLinkStyle}
                  aria-label={person.name}
                >
                  {person.photo ? (
                    <img
                      src={person.photo}
                      alt=""
                      aria-hidden="true"
                      style={avatarStyle}
                    />
                  ) : (
                    <span aria-hidden="true" style={avatarFallbackStyle}>
                      {person.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span style={{ minWidth: 0 }}>
                    <strong style={personNameStyle}>{person.name}</strong>
                    {person.role ? <small style={mutedStyle}>{person.role}</small> : null}
                  </span>
                </Link>
                <FollowButton targetUserId={person.uid} />
              </li>
            ))}
          </ul>
        ) : (
          <p style={mutedStyle}>
            {t("noResults")}
          </p>
        )}
      </section>
    </aside>
  );
}

const listStyle = {
  listStyle: "none",
  padding: 0,
  margin: 0,
};

const listItemStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  padding: "7px 0",
  lineHeight: 1.5,
};

const countStyle = {
  color: "#94a3b8",
  fontSize: "12px",
  flexShrink: 0,
};

const personStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "10px",
  padding: "9px 0",
  borderBottom: "1px solid #1e293b",
  flexWrap: "wrap",
};

const profileLinkStyle = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  color: "white",
  textDecoration: "none",
  minWidth: 0,
  flex: "1 1 120px",
};

const avatarStyle = {
  width: "38px",
  height: "38px",
  borderRadius: "50%",
  objectFit: "cover",
  flexShrink: 0,
};

const avatarFallbackStyle = {
  ...avatarStyle,
  display: "grid",
  placeItems: "center",
  background: "#334155",
  fontWeight: 700,
};

const personNameStyle = {
  display: "block",
  overflowWrap: "anywhere",
};

const mutedStyle = {
  color: "#94a3b8",
  fontSize: "13px",
  lineHeight: 1.5,
};

export default Rightbar;
