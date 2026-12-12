import { useRef, useState } from "react";
import { uploadStoryMediaToCloudinary } from "../services/cloudinaryUpload";
import { useTranslation } from "react-i18next";
import Icon from "./Icon";

import {
collection,
addDoc,
getCountFromServer,
query,
where,
serverTimestamp,
Timestamp,
doc,
getDoc,
} from "firebase/firestore";

import {
db,
auth,
} from "../firebase";


// Mirror Firestore rules' Map.get(key, default) behavior exactly. A stored null
// must remain null; replacing it with a client default can fail the rules check.
function profileRuleValue(profile, key, fallback) {
  return profile && Object.prototype.hasOwnProperty.call(profile, key)
    ? profile[key]
    : fallback;
}

const ALLOWED_STORY_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const ALLOWED_STORY_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function CreateStory({ onPublished }) {
const { t } = useTranslation();

const [storyText, setStoryText] =
useState("");

const [uploading, setUploading] =
useState(false);

const [uploadProgress, setUploadProgress] = useState(0);
const [uploadStage, setUploadStage] = useState("");

const [highContrast, setHighContrast] =
useState(false);

const [largeText, setLargeText] =
useState(false);

const imageInputRef = useRef(null);
const videoInputRef = useRef(null);

async function submitTextStory() {
try {
const user =
auth.currentUser;

  if (!user) {
    alert(t("storyLoginRequired"));
    return;
  }

  if (!storyText.trim()) {
    alert(
      t("storyWriteFirst")
    );
    return;
  }

  setUploading(true);

  const userRef = doc(
    db,
    "users",
    user.uid
  );

  setUploadStage("Saving text Story…");
  const storiesQuery = query(
    collection(db, "stories"),
    where("userId", "==", user.uid),
    where("expiresAt", ">", Timestamp.fromMillis(Date.now() + 5000))
  );
  const [userSnap, activeStoriesSnapshot] = await Promise.all([
    getDoc(userRef),
    getCountFromServer(storiesQuery),
  ]);
  const profile = userSnap.data();
  const activeStoryCount = activeStoriesSnapshot.data().count;

  if (
    activeStoryCount >=
    12
  ) {
    alert(
      t("storyMaxActive")
    );
    return;
  }

  const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);

  await addDoc(
  collection(
    db,
    "stories"
  ),
  {
    userId: user.uid,

    userName:
      profile?.fullName ||
      user.displayName ||
      "Inclura User",

    profilePhoto:
      profile?.profilePhoto ||
      profile?.photoURL ||
      user.photoURL ||
      "",

    verified: profileRuleValue(profile, "verified", false),
    badgeType: profileRuleValue(profile, "badgeType", ""),


    role: profileRuleValue(profile, "role", "user"),

    category:
      profile?.category ||
      "Member",

    accessibilityNeeds:
      profile?.accessibilityNeeds || [],

    premium: profileRuleValue(profile, "premium", false),
    premiumTier: profileRuleValue(profile, "premiumTier", ""),

      storyType: "text",

      storyText,

      storyUrl: "",

      accessibility: {
        highContrast,
        largeText,
      },

      createdAt:
        serverTimestamp(),

      expiresAt,

      views: [],
    }
  );

  setStoryText("");

  setUploadStage("");
  onPublished?.();
} catch (error) {
  console.error(error);

  alert(
    t("storyPostFailed")
  );
} finally {
  setUploading(false);
  setUploadStage("");
}

}

async function submitMediaStory(file, mediaType) {
  let stage = "checking account";
  try {
    const user = auth.currentUser;
    if (!user) {
      alert(t("storyLoginRequired"));
      return;
    }
    if (!file) return;

    const maxBytes = mediaType === "image" ? 10 * 1024 * 1024 : 50 * 1024 * 1024;
    if (file.size > maxBytes) {
      alert(t(mediaType === "image" ? "storyImageTooLarge" : "storyVideoTooLarge"));
      return;
    }
    if (mediaType === "image" && !ALLOWED_STORY_IMAGE_TYPES.has(file.type)) {
      alert(t("storyImageTypeError"));
      return;
    }
    if (mediaType === "video" && !ALLOWED_STORY_VIDEO_TYPES.has(file.type)) {
      alert(t("storyVideoTypeError"));
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    setUploadStage("Checking your Story limit…");
    stage = "checking active Story limit";

    // Check the active-story limit before uploading so rejected posts do not
    // leave orphaned media files in Firebase Storage.
    const ownStoriesQuery = query(
      collection(db, "stories"),
      where("userId", "==", user.uid),
      where("expiresAt", ">", Timestamp.fromMillis(Date.now() + 5000))
    );
    const [userSnap, activeStoriesSnapshot] = await Promise.all([
      getDoc(doc(db, "users", user.uid)),
      getCountFromServer(ownStoriesQuery),
    ]);
    const profile = userSnap.data();
    if (activeStoriesSnapshot.data().count >= 12) {
      alert(t("storyMaxActive"));
      return;
    }

    stage = "uploading media to Cloudinary";
    setUploadStage("Uploading media…");
    const uploadedMedia = await uploadStoryMediaToCloudinary(file, setUploadProgress);
    const mediaUrl = uploadedMedia.secureUrl;

    stage = "saving Story details to Firestore";
    setUploadStage("Finishing your Story…");
    await addDoc(collection(db, "stories"), {
      userId: user.uid,
      userName: profile?.fullName || user.displayName || "Inclura User",
      profilePhoto: profile?.profilePhoto || profile?.photoURL || user.photoURL || "",
      verified: profileRuleValue(profile, "verified", false),
      badgeType: profileRuleValue(profile, "badgeType", ""),
      role: profileRuleValue(profile, "role", "user"),
      category: profile?.category || "Member",
      accessibilityNeeds: profile?.accessibilityNeeds || [],
      premium: profileRuleValue(profile, "premium", false),
      premiumTier: profileRuleValue(profile, "premiumTier", ""),
      storyType: mediaType,
      storyText: storyText.trim(),
      storyUrl: mediaUrl,
      mediaUrl,
      mediaType: file.type,
      mediaProvider: "cloudinary",
      mediaResourceType: uploadedMedia.resourceType,
      accessibility: { highContrast, largeText },
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      views: [],
    });

    setStoryText("");
    setUploadStage("");
    onPublished?.();
  } catch (error) {
    console.error("Media story upload failed:", { stage, code: error?.code, message: error?.message, error });
    const reason = error?.code || error?.message || "unknown error";
    alert(`${t("storyPostFailed")} — ${stage} (${reason})`);
  } finally {
    setUploading(false);
    setUploadProgress(0);
    setUploadStage("");
  }
}

function handleImageSelection(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) submitMediaStory(file, "image");
}

function handleVideoSelection(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) submitMediaStory(file, "video");
}

const buttonStyle = {
  background: highContrast ? "#ffff00" : "#0f766e",
  border: highContrast ? "2px solid #ffffff" : "1px solid #5eead4",
  color: highContrast ? "#000000" : "#ffffff",
  fontWeight: 700,
  padding: "12px 16px",
  minHeight: "44px",
  borderRadius: "12px",
  cursor: "pointer",
};

return (
<div
style={{
background: highContrast ? "#000000" : "#1e293b",
color: "#ffffff",
padding: "16px",
borderRadius: "16px",
marginBottom: "20px",
border: highContrast ? "2px solid #ffffff" : "1px solid #475569",
}}
>
<h3
style={{
color: "#ffffff",
marginBottom: "12px",
fontSize: largeText ? "24px" : "18px",
}}
>
{t("createStoryTitle")}
</h3>

  <textarea
    value={storyText}
    onChange={(e) =>
      setStoryText(
        e.target.value
      )
    }
    placeholder={t("storyPlaceholder")}
    aria-label={t("storyInputLabel")}
    style={{
      width: "100%",
      minHeight: "90px",
      borderRadius:
        "12px",
      border: highContrast ? "2px solid #ffffff" : "1px solid #64748b",
      background: highContrast ? "#000000" : "#0f172a",
      color: "#ffffff",
      outline: highContrast ? "2px solid #ffff00" : "none",
      padding: "12px",
      marginBottom:
        "14px",
      boxSizing:
        "border-box",
      fontSize:
        largeText
          ? "22px"
          : "16px",
    }}
  />

  <div
    style={{
      display: "grid",
      gap: "12px",
      marginBottom: "16px",
      color: "#ffffff",
      background: highContrast ? "#000000" : "transparent",
      border: highContrast ? "2px solid #ffffff" : "none",
      borderRadius: "10px",
      padding: highContrast ? "12px" : "0",
      fontSize: largeText ? "20px" : "15px",
    }}
  >
    <label style={{ display: "flex", alignItems: "center", gap: "10px", minHeight: "44px", color: "#ffffff" }}>
      <input
        type="checkbox"
        checked={
          highContrast
        }
        onChange={(e) =>
          setHighContrast(
            e.target
              .checked
          )
        }
      />
      <Icon name="contrast" size={17} /> {t("highContrast")}
    </label>

    <label style={{ display: "flex", alignItems: "center", gap: "10px", minHeight: "44px", color: "#ffffff" }}>
      <input
        type="checkbox"
        checked={
          largeText
        }
        onChange={(e) =>
          setLargeText(
            e.target
              .checked
          )
        }
      />
      <Icon name="type" size={17} /> {t("largeTextMode")}
    </label>
  </div>

  <div
    style={{
      display: "flex",
      gap: "10px",
      flexWrap:
        "wrap",
    }}
  >
    <button
      onClick={submitTextStory}
      disabled={uploading}
      style={{ ...buttonStyle, opacity: uploading ? 0.65 : 1 }}
    >
      <Icon name="fileText" size={17} /> {t("postStory")}
    </button>

    <button
      type="button"
      onClick={() => imageInputRef.current?.click()}
      disabled={uploading}
      style={{ ...buttonStyle, opacity: uploading ? 0.65 : 1 }}
    >
      <Icon name="image" size={17} /> {t("imageStory")}
    </button>

    <button
      type="button"
      onClick={() => videoInputRef.current?.click()}
      disabled={uploading}
      style={{ ...buttonStyle, opacity: uploading ? 0.65 : 1 }}
    >
      <Icon name="video" size={17} /> {t("videoStory")}
    </button>
  </div>

  <input
    ref={imageInputRef}
    type="file"
    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
    onChange={handleImageSelection}
    style={{ display: "none" }}
  />

  <input
    ref={videoInputRef}
    type="file"
    accept="video/mp4,video/webm,video/quicktime"
    onChange={handleVideoSelection}
    style={{ display: "none" }}
  />

  {uploading && (
    <p role="status" aria-live="polite" style={{ marginTop: "12px", color: "#38bdf8" }}>
      {uploadStage || t("postingStory")} {uploadProgress > 0 ? `${uploadProgress}%` : ""}
    </p>
  )}
</div>

);
}

export default CreateStory;
