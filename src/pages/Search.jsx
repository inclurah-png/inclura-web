import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  where,
  serverTimestamp,
  query as firestoreQuery,
  orderBy,
  startAt,
  endAt,
  startAfter,
  limit,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { useTranslation } from "react-i18next";

const PAGE_SIZE = 30;

function Search() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [queryText, setQueryText] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [lastDocument, setLastDocument] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const activeSearchTermRef = useRef(searchTerm);
  activeSearchTermRef.current = searchTerm;

  // Keep this member's own safe directory record current. This also gradually
  // upgrades existing accounts to the normalized search field when they sign in.
  useEffect(() => {
    let active = true;
    async function syncOwnDirectoryProfile() {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      try {
        const ownProfileSnapshot = await getDoc(doc(db, "users", currentUser.uid));
        if (!active || !ownProfileSnapshot.exists()) return;
        const profile = ownProfileSnapshot.data();
        if (profile.memberDirectoryDiscoverable !== true) {
          await deleteDoc(doc(db, "memberDirectory", currentUser.uid));
          return;
        }
        const fullName =
          typeof profile.fullName === "string" && profile.fullName.trim()
            ? profile.fullName.trim()
            : (currentUser.displayName || "").trim();
        if (!fullName) return;
        await setDoc(doc(db, "memberDirectory", currentUser.uid), {
          uid: currentUser.uid,
          fullName,
          fullNameLower: fullName.toLowerCase(),
          photoURL: typeof profile.photoURL === "string"
            ? profile.photoURL
            : (profile.profilePhoto || currentUser.photoURL || ""),
          location: typeof profile.location === "string" ? profile.location : "",
          category: typeof profile.category === "string"
            ? profile.category
            : (typeof profile.verificationCategory === "string" ? profile.verificationCategory : ""),
          accountType: typeof profile.accountType === "string" ? profile.accountType : "individual",
          bio: typeof profile.bio === "string" ? profile.bio : "",
          discoverable: true,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch (publishError) {
        console.warn("Own member directory sync failed:", publishError);
      }
    }
    syncOwnDirectoryProfile();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const normalized = searchTerm.trim().toLowerCase();
    if (!normalized) {
      setUsers([]);
      setLastDocument(null);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setError("");
      return () => { active = false; };
    }

    async function runSearch() {
      setLoading(true);
      setError("");
      setUsers([]);
      setLastDocument(null);
      setHasMore(false);
      setLoadingMore(false);
      try {
        const searchQuery = firestoreQuery(
          collection(db, "memberDirectory"),
          where("discoverable", "==", true),
          orderBy("fullNameLower"),
          startAt(normalized),
          endAt(normalized + "\uf8ff"),
          limit(PAGE_SIZE)
        );
        const snapshot = await getDocs(searchQuery);
        if (!active) return;
        setUsers(snapshot.docs.map((directoryDoc) => ({
          id: directoryDoc.id,
          ...directoryDoc.data(),
        })));
        setLastDocument(snapshot.docs[snapshot.docs.length - 1] || null);
        setHasMore(snapshot.size === PAGE_SIZE);
      } catch (err) {
        console.error("Failed to search member directory:", err);
        if (active) setError(t("error"));
      } finally {
        if (active) setLoading(false);
      }
    }
    runSearch();
    return () => { active = false; };
  }, [searchTerm, retryCount, t]);

  const loadMore = useCallback(async () => {
    if (!searchTerm.trim() || !lastDocument || loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const normalized = searchTerm.trim().toLowerCase();
      const nextQuery = firestoreQuery(
        collection(db, "memberDirectory"),
        where("discoverable", "==", true),
        orderBy("fullNameLower"),
        endAt(normalized + "\uf8ff"),
        startAfter(lastDocument),
        limit(PAGE_SIZE)
      );
      const snapshot = await getDocs(nextQuery);
      if (activeSearchTermRef.current.trim().toLowerCase() !== normalized) return;
      const nextUsers = snapshot.docs.map((directoryDoc) => ({
        id: directoryDoc.id,
        ...directoryDoc.data(),
      }));
      setUsers((current) => {
        const seen = new Set(current.map((member) => member.id));
        return [...current, ...nextUsers.filter((member) => !seen.has(member.id))];
      });
      setLastDocument(snapshot.docs[snapshot.docs.length - 1] || lastDocument);
      setHasMore(snapshot.size === PAGE_SIZE);
    } catch (err) {
      console.error("Unable to load more member search results:", err);
      if (activeSearchTermRef.current.trim().toLowerCase() === searchTerm.trim().toLowerCase()) {
        setError(t("error"));
      }
    } finally {
      setLoadingMore(false);
    }
  }, [searchTerm, lastDocument, loadingMore, hasMore, t]);

  const handleSearch = () => setSearchTerm(queryText.trim());

  return (
    <div style={{ background: "#020617", minHeight: "100vh", padding: "24px", color: "white" }}>
      <button
        type="button"
        onClick={() => navigate(-1)}
        style={{ background: "#334155", color: "white", padding: "10px 16px", border: "none", borderRadius: "10px", cursor: "pointer", marginBottom: "20px" }}
      >
        ← {t("back")}
      </button>

      <h1>{t("search")} {t("statsUser")}</h1>
      <div style={{ display: "flex", gap: "10px", alignItems: "stretch", marginBottom: "20px" }}>
        <input
          type="search"
          placeholder={t("searchPlaceholder")}
          value={queryText}
          onChange={(event) => setQueryText(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") handleSearch(); }}
          aria-label={t("search")}
          style={{ flex: 1, minWidth: 0, boxSizing: "border-box", padding: "16px", borderRadius: "14px", border: "none" }}
        />
        <button
          type="button"
          onClick={handleSearch}
          style={{ background: "#16a34a", color: "white", padding: "0 18px", border: "none", borderRadius: "14px", cursor: "pointer", fontWeight: "600" }}
        >
          {t("search")}
        </button>
      </div>

      {loading && <p role="status">{t("loading")}</p>}
      {!loading && error && (
        <div>
          <p role="alert">{error}</p>
          <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
            {t("retry")}
          </button>
        </div>
      )}
      {!loading && !error && searchTerm && users.length === 0 && <p>{t("noResults")}</p>}

      {users.map((user) => (
        <div
          key={user.id}
          role="button"
          tabIndex={0}
          onClick={() => navigate(`/user/${user.id}`)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              navigate(`/user/${user.id}`);
            }
          }}
          style={{ background: "#1e293b", padding: "16px", borderRadius: "14px", marginBottom: "12px", cursor: "pointer" }}
        >
          <h3>{user.fullName || t("statsUser")}</h3>
          <p>{user.category || t("statsUser")}</p>
        </div>
      ))}

      {hasMore && !loading && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loadingMore}
          style={{ display: "block", width: "100%", padding: "14px", border: "1px solid #334155", borderRadius: "12px", background: "#0f172a", color: "white", cursor: loadingMore ? "wait" : "pointer" }}
        >
          {loadingMore ? t("loading") : t("loadMore", { defaultValue: "Load more members" })}
        </button>
      )}
    </div>
  );
}

export default Search;
