import { useEffect, useRef, useState } from "react";
import { addDoc, collection, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { auth, db } from "../firebase";
import { deleteProfileGalleryMedia, uploadProfileGalleryMedia } from "../services/cloudinaryUpload";

const panel = { background: "#0f172a", border: "1px solid #334155", borderRadius: 16, padding: 16, color: "#f8fafc" };
const button = { border: 0, borderRadius: 10, padding: "10px 14px", fontWeight: 700, cursor: "pointer", background: "#0d9488", color: "white" };
const secondaryButton = { ...button, background: "#334155" };

export default function ProfileGallery({ userId, isOwner = false, showUploader = true }) {
  const [items, setItems] = useState([]);
  const [caption, setCaption] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [galleryOpen, setGalleryOpen] = useState(true);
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

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function handleFileSelection(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    if (!file) return;
    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      setMessage("Sign in to your own account to add gallery media.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setMessage("Media selected. Add its caption, then tap Save to gallery.");
  }

  function clearSelection() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl("");
    setCaption("");
    setMessage("Selection cancelled. Your existing gallery items are unchanged.");
  }

  async function saveToGallery() {
    if (!selectedFile || busy) return;
    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      setMessage("Your session could not be verified. Sign in again and retry.");
      return;
    }
    const file = selectedFile;
    const savedCaption = String(caption || "").trim().slice(0, 300);
    const mediaType = file.type.startsWith("video/") ? "video" : "image";
    setBusy(true);
    setMessage("Preparing your media…");
    try {
      const uploaded = await uploadProfileGalleryMedia(file, (percent) => {
        setMessage(`Uploading ${file.name} — ${percent}%`);
      });
      if (!uploaded?.secureUrl || !uploaded?.publicId) throw new Error("The media upload did not return a valid saved file. Please retry.");
      setMessage("Saving your media and caption to your gallery…");
      const galleryRecord = {
        ownerId: userId,
        mediaType,
        secureUrl: uploaded.secureUrl,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType || mediaType,
        caption: savedCaption,
        visibility: "public",
        createdAt: serverTimestamp(),
      };
      const savedRecord = await addDoc(collection(db, "profileGallery"), galleryRecord);
      setMessage("Checking that your gallery item was saved…");
      // Keep the selection and caption until Firestore confirms the new record is readable.
      const { getDoc, doc } = await import("firebase/firestore");
      const confirmation = await getDoc(doc(db, "profileGallery", savedRecord.id));
      if (!confirmation.exists()) throw new Error("The upload finished, but the gallery record could not be confirmed. Your caption has been kept; please retry or contact support before uploading again.");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl("");
      setCaption("");
      setGalleryOpen(true);
      setMessage(savedCaption ? "Saved successfully. Your media and caption are stored in your gallery." : "Saved successfully to your gallery.");
    } catch (error) {
      console.error("Profile gallery save failed:", error);
      setMessage(error?.message || "The media could not be saved. Your selection and caption have been kept so you can retry.");
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(item) {
    if (!isOwner || auth.currentUser?.uid !== userId) return;
    if (!window.confirm("Remove this item from your gallery?")) return;
    const previousItems = items;
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    setMessage("Removing media…");
    try {
      await deleteProfileGalleryMedia(item.id);
      setMessage("Media removed from your gallery.");
    } catch (error) {
      console.error("Gallery item deletion failed:", error);
      setItems(previousItems);
      setMessage(error?.message || "This item could not be removed. Please try again.");
    }
  }

  return (
    <section style={{ ...panel, marginTop: 22 }} aria-label="Profile media gallery">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div><h2 style={{ margin: 0 }}>Media gallery</h2><p style={{ margin: "6px 0 0", color: "#cbd5e1" }}>One gallery for all saved photos and videos</p></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" style={secondaryButton} onClick={() => setGalleryOpen((open) => !open)} aria-expanded={galleryOpen} aria-controls="inclura-combined-gallery">▦ Gallery ({items.length})</button>
          {isOwner && <button type="button" style={button} onClick={() => inputRef.current?.click()} disabled={busy}>＋ Upload media</button>}
        </div>
      </div>
      {isOwner && showUploader && <div style={{ marginTop: 14 }}>
        <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime" onChange={handleFileSelection} disabled={busy} aria-label="Choose one photo or video" style={{ display: "none" }} />
        {selectedFile && <div style={{ marginTop: 12, padding: 12, border: "1px solid #475569", borderRadius: 12 }}>
          <p style={{ marginTop: 0, overflowWrap: "anywhere" }}><strong>Selected:</strong> {selectedFile.name}</p>
          {selectedFile.type.startsWith("video/") ? <video src={previewUrl} controls playsInline preload="metadata" style={{ width: "100%", maxHeight: 260, borderRadius: 10, background: "#020617" }} /> : <img src={previewUrl} alt="Preview of selected gallery photo" style={{ width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 10, background: "#020617" }} />}
          <label htmlFor="inclura-gallery-caption" style={{ display: "block", margin: "12px 0 6px" }}>Caption for this {selectedFile.type.startsWith("video/") ? "video" : "photo"} (optional)</label>
          <textarea id="inclura-gallery-caption" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={300} rows={3} placeholder="Write a caption that will be saved with this media" disabled={busy} style={{ width: "100%", boxSizing: "border-box", padding: 11, borderRadius: 9, border: "1px solid #64748b", background: "#020617", color: "white", resize: "vertical" }} />
          <p style={{ color: "#fbbf24", fontSize: 13, lineHeight: 1.5 }}>Gallery items are public to signed-in Inclura members. Do not upload private or sensitive media. Images up to 5 MB and videos up to 30 MB are supported.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" style={button} onClick={saveToGallery} disabled={busy}>{busy ? "Saving…" : "Save to gallery"}</button>
            <button type="button" style={secondaryButton} onClick={clearSelection} disabled={busy}>Cancel</button>
          </div>
        </div>}
        {!selectedFile && <p style={{ color: "#cbd5e1", fontSize: 13 }}>Choose a photo or video, add its caption, then save it. Uploading and gallery viewing are separate actions.</p>}
      </div>}
      {busy && <p role="status" aria-live="polite">{message}</p>}
      {!busy && message && <p role="status" aria-live="polite">{message}</p>}
      {galleryOpen && <div id="inclura-combined-gallery" style={{ marginTop: 16 }}>
        <h3 style={{ margin: "0 0 12px" }}>Your photos and videos</h3>
        {items.length === 0 ? <p style={{ color: "#cbd5e1" }}>No media has been saved yet.</p> : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(140px,1fr))", gap: 12 }}>
          {items.map((item) => <article key={item.id} style={{ minWidth: 0 }}>
            {item.mediaType === "video" ? <video src={item.secureUrl} controls playsInline preload="metadata" aria-label={item.caption || "Profile video"} style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 10, background: "#020617" }} /> : <a href={item.secureUrl} target="_blank" rel="noreferrer" aria-label={item.caption || "Open profile photo"}><img src={item.secureUrl} alt={item.caption || "Profile gallery photo"} loading="lazy" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 10 }} /></a>}
            <p style={{ fontSize: 13, overflowWrap: "anywhere", minHeight: 18 }}>{item.caption || " "}</p>
            {isOwner && <button type="button" onClick={() => removeItem(item)} style={{ ...button, background: "#991b1b", padding: "7px 10px", fontSize: 12 }}>Remove</button>}
          </article>)}
        </div>}
      </div>}
    </section>
  );
}
