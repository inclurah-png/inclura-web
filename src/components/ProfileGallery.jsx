import { useEffect, useRef, useState } from "react";
import { addDoc, collection, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { auth, db } from "../firebase";
import { deleteProfileGalleryMedia, uploadProfileGalleryMedia } from "../services/cloudinaryUpload";

const panel = { background: "#0f172a", border: "1px solid #334155", borderRadius: 16, padding: 16, color: "#f8fafc" };
const button = { border: 0, borderRadius: 10, padding: "10px 14px", fontWeight: 700, cursor: "pointer", background: "#0d9488", color: "white" };

export default function ProfileGallery({ userId, isOwner = false }) {
  const [items, setItems] = useState([]);
  const [tab, setTab] = useState("photos");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (!userId || !auth.currentUser) { setItems([]); return undefined; }
    const base = collection(db, "profileGallery");
    const mediaQuery = isOwner
      ? query(base, where("ownerId", "==", userId))
      : query(base, where("ownerId", "==", userId), where("visibility", "==", "public"));
    return onSnapshot(mediaQuery, (snapshot) => {
      setItems(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
      setMessage("");
    }, (error) => {
      console.error("Profile gallery loading failed:", error);
      setMessage("The gallery could not be loaded. Please try again later.");
    });
  }, [userId, isOwner]);

  async function handleUpload(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    if (!auth.currentUser || auth.currentUser.uid !== userId) { setMessage("Sign in to your own account to upload gallery media."); return; }
    setBusy(true); setMessage("Uploading media. Please keep this page open.");
    try {
      for (const file of files) {
        setMessage(`Preparing ${file.type.startsWith("video/") ? "video" : "photo"} upload…`);
        const uploaded = await uploadProfileGalleryMedia(file, (percent) => {
          setMessage(`Uploading ${file.name} — ${percent}%`);
        });
        await addDoc(collection(db, "profileGallery"), {
          ownerId: userId, mediaType: file.type.startsWith("video/") ? "video" : "image",
          secureUrl: uploaded.secureUrl, publicId: uploaded.publicId, resourceType: uploaded.resourceType,
          caption: caption.trim().slice(0, 300), visibility: "public", createdAt: serverTimestamp(),
        });
      }
      setCaption(""); setMessage("Upload complete. Your media is now visible on your public profile.");
    } catch (error) {
      console.error("Profile gallery upload failed:", error);
      setMessage(error?.message || "Upload failed. Please try again.");
    } finally { setBusy(false); }
  }

  async function removeItem(item) {
    if (!isOwner || auth.currentUser?.uid !== userId) return;
    if (!window.confirm("Remove this item from your gallery?")) return;
    try { await deleteProfileGalleryMedia(item.id); }
    catch (error) { console.error("Gallery item deletion failed:", error); setMessage(error?.message || "This item could not be removed. Please try again."); }
  }

  const visibleItems = items.filter((item) => item.mediaType === (tab === "videos" ? "video" : "image"));
  return (
    <section style={{ ...panel, marginTop: 22 }} aria-label="Profile media gallery">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div><h2 style={{ margin: 0 }}>Media gallery</h2><p style={{ margin: "6px 0 0", color: "#cbd5e1" }}>Photos and videos shared on this profile</p></div>
        {isOwner && <button type="button" style={button} onClick={() => inputRef.current?.click()} disabled={busy}>＋ Upload media</button>}
      </div>
      {isOwner && <div style={{ marginTop: 14 }}>
        <label htmlFor="inclura-gallery-caption" style={{ display: "block", marginBottom: 6 }}>Caption (optional)</label>
        <input id="inclura-gallery-caption" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={300} placeholder="Add a caption for your uploads" style={{ width: "100%", boxSizing: "border-box", padding: 11, borderRadius: 9, border: "1px solid #64748b", background: "#020617", color: "white" }} />
        <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime" multiple onChange={handleUpload} disabled={busy} aria-label="Choose photos or videos" style={{ display: "none" }} />
        <p style={{ color: "#fbbf24", fontSize: 13, lineHeight: 1.5 }}>Privacy notice: gallery uploads are public and may be viewed by signed-in Inclura members. Do not upload private or sensitive media. Images up to 5 MB and videos up to 30 MB are supported.</p>
      </div>}
      <div role="tablist" aria-label="Gallery media type" style={{ display: "flex", gap: 8, margin: "16px 0" }}>
        {["photos", "videos"].map((value) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)} style={{ ...button, background: tab === value ? "#0d9488" : "#334155" }}>{value === "photos" ? "Photos" : "Videos"}</button>)}
      </div>
      {busy && <p role="status" aria-live="polite">Uploading…</p>}
      {message && <p role="status" aria-live="polite">{message}</p>}
      {visibleItems.length === 0 ? <p style={{ color: "#cbd5e1" }}>No {tab} have been shared yet.</p> : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(140px,1fr))", gap: 12 }}>
        {visibleItems.map((item) => <article key={item.id} style={{ minWidth: 0 }}>
          {item.mediaType === "video" ? <video src={item.secureUrl} controls playsInline preload="metadata" aria-label={item.caption || "Profile video"} style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 10, background: "#020617" }} /> : <a href={item.secureUrl} target="_blank" rel="noreferrer" aria-label={item.caption || "Open profile photo"}><img src={item.secureUrl} alt={item.caption || "Profile gallery photo"} loading="lazy" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 10 }} /></a>}
          {item.caption && <p style={{ fontSize: 13, overflowWrap: "anywhere" }}>{item.caption}</p>}
          {isOwner && <button type="button" onClick={() => removeItem(item)} style={{ ...button, background: "#991b1b", padding: "7px 10px", fontSize: 12 }}>Remove</button>}
        </article>)}
      </div>}
    </section>
  );
}
