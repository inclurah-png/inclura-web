import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  startAfter,
  startAt,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import Icon from "./Icon";

const PAGE_SIZE = 40;
const DISPLAY_SIZE = 8;

function dailyAnchor(uid) {
  const day = Math.floor(Date.now() / 86400000);
  let hash = 2166136261 ^ day;
  for (let index = 0; index < uid.length; index += 1) {
    hash ^= uid.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function CommunityHighlights() {
  const { t } = useTranslation();
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [wrapped, setWrapped] = useState(false);
  const [seenIds, setSeenIds] = useState([]);
  const [following, setFollowing] = useState([]);
  const [displayOffset, setDisplayOffset] = useState(0);

  const fetchPage = useCallback(async (reset = false) => {
    const user = auth.currentUser;
    if (!user) {
      setLoading(false);
      setHasMore(false);
      return;
    }
    if (reset) {
      setCursor(null);
      setWrapped(false);
      setSeenIds([]);
      setMembers([]);
      setDisplayOffset(0);
    }
    setLoadError(false);
    if (reset) setLoading(true);
    else setLoadingMore(true);

    try {
      let profileFollowing = following;
      if (reset) {
        const profile = await getDoc(doc(db, "users", user.uid));
        const data = profile.exists() ? profile.data() : {};
        profileFollowing = Array.isArray(data.following) ? data.following : [];
        setFollowing(profileFollowing);
      }

      const directory = query(
        collection(db, "memberDirectory"),
        where("discoverable", "==", true)
      );
      let pageQuery;
      let didWrap = reset ? false : wrapped;
      if (reset) {
        pageQuery = query(
          directory,
          orderBy(documentId()),
          startAt(dailyAnchor(user.uid)),
          limit(PAGE_SIZE)
        );
      } else if (cursor) {
        pageQuery = query(
          directory,
          orderBy(documentId()),
          startAfter(cursor),
          limit(PAGE_SIZE)
        );
      } else if (!didWrap) {
        // Wrap once at the end of the UID-ordered directory. This keeps every
        // member reachable without downloading or listening to the collection.
        didWrap = true;
        pageQuery = query(directory, orderBy(documentId()), startAt(""), limit(PAGE_SIZE));
      } else {
        setHasMore(false);
        return;
      }

      let snapshot = await getDocs(pageQuery);
      if (!snapshot.size && !didWrap) {
        didWrap = true;
        snapshot = await getDocs(query(
          directory,
          orderBy(documentId()),
          startAt(""),
          limit(PAGE_SIZE)
        ));
      }

      if (!snapshot.size) {
        setHasMore(false);
        return;
      }

      const alreadySeen = new Set(reset ? [] : seenIds);
      const nextSeen = [...(reset ? [] : seenIds)];
      const excluded = new Set([user.uid, ...profileFollowing]);
      const nextMembers = [];
      snapshot.docs.forEach((memberDoc) => {
        if (alreadySeen.has(memberDoc.id)) return;
        alreadySeen.add(memberDoc.id);
        nextSeen.push(memberDoc.id);
        const member = { uid: memberDoc.id, ...memberDoc.data() };
        const name = typeof member.fullName === "string"
          ? member.fullName.trim()
          : typeof member.name === "string"
            ? member.name.trim()
            : "";
        if (
          !name ||
          excluded.has(member.uid) ||
          ["inclura user", "inclura member", "user", "member", "friend"].includes(name.toLowerCase())
        ) return;
        nextMembers.push({ ...member, displayName: name });
      });

      setCursor(snapshot.docs[snapshot.docs.length - 1]);
      setSeenIds(nextSeen);
      setMembers(nextMembers);
      setDisplayOffset(0);
      setWrapped(didWrap);
      setHasMore(snapshot.size === PAGE_SIZE || !didWrap);
    } catch (error) {
      console.error("Community highlights page could not be loaded:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [cursor, following, seenIds, wrapped]);

  useEffect(() => {
    fetchPage(true);
  }, []); // Initial bounded page; more pages are fetched only on request.

  const featuredMembers = members.slice(displayOffset, displayOffset + DISPLAY_SIZE);

  return (
    <section
      aria-labelledby="community-highlights-heading"
      style={{
        background: "linear-gradient(135deg, #063b35 0%, #0f2929 58%, #172b25 100%)",
        border: "1px solid rgba(212, 175, 55, 0.35)",
        padding: "18px",
        borderRadius: "18px",
        marginBottom: "16px",
        color: "#f8fafc",
      }}
    >
      <h2 id="community-highlights-heading">
        <Icon name="star" size={20} /> <span>{t("communityHighlightsTitle")}</span>
      </h2>
      <p style={{ color: "#cbd5e1", marginTop: "-4px", lineHeight: 1.5 }}>
        {t("communityHighlightsDescription", { defaultValue: "Discover members across Inclura — including people you have not connected with yet." })}
      </p>

      {loading ? (
        <p role="status">{t("loading")}</p>
      ) : loadError ? (
        <div>
          <p role="alert">{t("error")}</p>
          <button type="button" onClick={() => fetchPage(members.length === 0)}>{t("retry", { defaultValue: "Retry" })}</button>
        </div>
      ) : featuredMembers.length === 0 ? (
        <p>{t("noResults")}</p>
      ) : (
        <ul
          aria-label={t("communityHighlightsTitle")}
          style={{
            listStyle: "none",
            padding: 0,
            margin: 0,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: "12px",
          }}
        >
          {featuredMembers.map((member) => {
            const role = member.accountType || member.category || "";
            const bio = typeof member.bio === "string" ? member.bio.trim() : "";
            return (
              <li key={member.uid} style={{ minWidth: 0, background: "rgba(2, 22, 20, 0.72)", border: "1px solid rgba(45, 212, 191, 0.28)", borderRadius: "14px", padding: "14px" }}>
                <Link
                  to={`/user/${member.uid}`}
                  aria-label={member.displayName}
                  style={{ display: "flex", alignItems: "center", gap: "10px", color: "#f8fafc", textDecoration: "none", fontWeight: 700, overflowWrap: "anywhere" }}
                >
                  {member.photoURL ? (
                    <img src={member.photoURL} alt="" aria-hidden="true" loading="lazy" style={{ width: "44px", height: "44px", borderRadius: "50%", objectFit: "cover", flexShrink: 0 }} />
                  ) : (
                    <span aria-hidden="true" style={{ width: "44px", height: "44px", borderRadius: "50%", display: "grid", placeItems: "center", flexShrink: 0, background: "#115e59", color: "#fef3c7", fontSize: "18px" }}>
                      {member.displayName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span>{member.displayName}</span>
                </Link>
                {role ? <p style={{ color: "#fbbf24", fontSize: "13px", margin: "10px 0 0" }}>{role}</p> : null}
                {member.location ? <p style={{ color: "#99f6e4", fontSize: "12px", margin: "6px 0 0" }}>{member.location}</p> : null}
                {bio ? <p style={{ color: "#cbd5e1", fontSize: "13px", lineHeight: 1.5, margin: "8px 0 0", overflowWrap: "anywhere" }}>{bio.length > 150 ? `${bio.slice(0, 147)}…` : bio}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
      {!loading && !loadError && (hasMore || displayOffset + DISPLAY_SIZE < members.length) && (
        <button
          type="button"
          onClick={() => (displayOffset + DISPLAY_SIZE < members.length
            ? setDisplayOffset((offset) => offset + DISPLAY_SIZE)
            : fetchPage(false))}
          disabled={loadingMore}
          style={{ marginTop: "14px", minHeight: "44px", padding: "10px 16px", borderRadius: "10px", border: "1px solid rgba(45,212,191,.45)", background: "#0f766e", color: "white", cursor: loadingMore ? "wait" : "pointer" }}
        >
          {loadingMore ? t("loading") : t("loadMore", { defaultValue: "Discover more members" })}
        </button>
      )}
    </section>
  );
}

export default CommunityHighlights;
