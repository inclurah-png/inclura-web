import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  startAfter,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAuth } from "../context/AuthContext";
import Icon from "./Icon";
import FollowButton from "./FollowButton";

const PAGE_SIZE = 40;
const DISPLAY_SIZE = 8;

function CommunityHighlights() {
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [seenIds, setSeenIds] = useState([]);
  const [following, setFollowing] = useState([]);
  const [displayOffset, setDisplayOffset] = useState(0);

  const fetchPage = useCallback(async (reset = false) => {
    const activeUser = user || auth.currentUser;
    if (!activeUser) {
      setLoading(false);
      setHasMore(false);
      return;
    }
    if (reset) {
      setCursor(null);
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
        const profile = await getDoc(doc(db, "users", activeUser.uid));
        const data = profile.exists() ? profile.data() : {};
        profileFollowing = Array.isArray(data.following) ? data.following : [];
        setFollowing(profileFollowing);
      }

      const directory = query(
        collection(db, "memberDirectory"),
        where("discoverable", "==", true)
      );
      // Rely on Firestore's implicit document-name ordering so discovery does
      // not depend on a separately deployed composite index or fullNameLower
      // being present on every opted-in directory record. Snapshot pagination
      // remains deterministic and each request stays bounded.
      const pageQuery = reset || !cursor
        ? query(directory, limit(PAGE_SIZE))
        : query(directory, startAfter(cursor), limit(PAGE_SIZE));

      let snapshot;
      try {
        snapshot = await getDocs(pageQuery);
      } catch (firstError) {
        // Transient mobile/network failures should not show the error panel
        // immediately. Permission errors are not retried.
        if (String(firstError?.code || "") === "permission-denied") throw firstError;
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        snapshot = await getDocs(pageQuery);
      }
      if (!snapshot.size) {
        setHasMore(false);
        return;
      }

      const alreadySeen = new Set(reset ? [] : seenIds);
      const nextSeen = [...(reset ? [] : seenIds)];
      const excluded = new Set([activeUser.uid, ...profileFollowing]);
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
      setMembers((current) => reset ? nextMembers : [...current, ...nextMembers]);
      setDisplayOffset(0);
      setHasMore(snapshot.size === PAGE_SIZE);
    } catch (error) {
      console.error("Community highlights page could not be loaded:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [cursor, following, seenIds, user]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setMembers([]);
      setLoading(false);
      setHasMore(false);
      setLoadError(false);
      return;
    }
    fetchPage(true);
    // Initial bounded page after auth is ready; more pages are fetched only on request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.uid]);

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
        <div>
          <p>{t("communityHighlightsEmpty", { defaultValue: "No new suggestions are available right now. Members appear here when they choose to be discoverable." })}</p>
          <Link to="/search" style={{ color: "#99f6e4", fontWeight: 700, textDecoration: "underline" }}>{t("communityFindMembers", { defaultValue: "Search all discoverable members" })}</Link>
        </div>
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
                <div style={{ marginTop: "12px" }}><FollowButton targetUserId={member.uid} /></div>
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
