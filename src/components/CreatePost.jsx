import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";

import {
  collection,
  addDoc,
  serverTimestamp,
  doc,
  getDoc,
} from "firebase/firestore";

import { db, auth } from "../firebase";
import { SUPPORTED_LANGUAGES } from "../config/languages";

import {
  addVideoPost,
  addTextPost,
} from "../utils/creatorScore";

import {
  detectLanguage,
} from "../translation/languageDetector";

function normalizeLanguageCode(code = "") {
  const normalized = String(code)
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");

  if (
    normalized === "zh-tw" ||
    normalized === "zh-hant"
  ) {
    return "zh-TW";
  }

  return normalized || "en";
}

function normalizeCaptionLanguageCode(value = "") {
  const normalized = String(value).trim().toLowerCase().replace(/_/g, "-");
  const match = SUPPORTED_LANGUAGES.find((language) =>
    normalized === language.code || normalized.startsWith(language.code + "-")
  );
  return match?.code || "en";
}

function getProfileName(profile, user) {
  const fullName =
    typeof profile?.fullName === "string"
      ? profile.fullName.trim()
      : "";

  if (fullName) return fullName;

  const profileDisplayName =
    typeof profile?.displayName === "string"
      ? profile.displayName.trim()
      : "";

  if (profileDisplayName) return profileDisplayName;

  const profileName =
    typeof profile?.name === "string"
      ? profile.name.trim()
      : "";

  if (profileName) return profileName;

  const firstName =
    typeof profile?.firstName === "string"
      ? profile.firstName.trim()
      : "";

  const lastName =
    typeof profile?.lastName === "string"
      ? profile.lastName.trim()
      : "";

  const combinedName =
    `${firstName} ${lastName}`.trim();

  if (combinedName) return combinedName;

  const authDisplayName =
    typeof user?.displayName === "string"
      ? user.displayName.trim()
      : "";

  if (authDisplayName) return authDisplayName;

  return "";
}

const ACCESSIBILITY_TAGS = [
  "Alt Text",
  "Captions",
  "Sign Language",
  "Easy Read",
  "Sensory Warning",
  "Screen Reader Friendly",
];

const ACCESSIBILITY_TAG_LABELS = {
  "Alt Text": "postAccessibility.altText",
  Captions: "postAccessibility.captions",
  "Sign Language": "postAccessibility.signLanguage",
  "Easy Read": "postAccessibility.easyRead",
  "Sensory Warning": "postAccessibility.sensoryWarning",
  "Screen Reader Friendly": "postAccessibility.screenReaderFriendly",
};

function getErrorMessage(error) {
  if (error?.code) {
    return `${error.message || "Unknown error"} (Firebase code: ${error.code})`;
  }

  return error?.message || "Unknown error";
}

const MEDIA_API_BASE = "https://inclura-ifse-backend.onrender.com/api/media";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
const MAX_CAPTIONS_SIZE = 1 * 1024 * 1024;

async function uploadPostMedia(file, category, user) {
  const token = await user.getIdToken();
  const formData = new FormData();
  formData.append("category", category);
  formData.append("file", file);

  const response = await fetch(`${MEDIA_API_BASE}/upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success || !data.secureUrl || !data.publicId) {
    throw new Error(data.message || "Inclura could not complete the media upload.");
  }

  return {
    secureUrl: data.secureUrl,
    publicId: data.publicId,
    resourceType: data.resourceType,
  };
}

function CreatePost() {
  const { t, i18n } = useTranslation();
  const [captionsLanguage, setCaptionsLanguage] = useState(() =>
    normalizeCaptionLanguageCode(i18n.resolvedLanguage || i18n.language || "en")
  );
  const [postText, setPostText] = useState("");
  const [category, setCategory] = useState("General");
  const [loading, setLoading] = useState(false);
  const [publishingStage, setPublishingStage] = useState("");

  const [imageFile, setImageFile] = useState(null);
  const [imageAlt, setImageAlt] = useState("");
  const [videoFile, setVideoFile] = useState(null);
  const [captionsFile, setCaptionsFile] = useState(null);

  const [showAccessibilityOptions, setShowAccessibilityOptions] =
    useState(false);

  const [selectedAccessibilityTags, setSelectedAccessibilityTags] =
    useState([]);

  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const captionsInputRef = useRef(null);

  async function handlePost() {
    if (loading) return;

    const cleanPostText = postText.trim();

    if (!cleanPostText && !imageFile && !videoFile) {
      alert(t("postAddContent"));
      return;
    }

    if (imageFile && imageAlt.trim().length < 5) {
      alert(t("postImageAltRequired"));
      return;
    }

    if (captionsFile && !videoFile) {
      alert(t("postCaptionsRequiresVideo"));
      return;
    }

    if (imageFile && videoFile) {
      alert(
        t("postOneMediaOnly")
      );
      return;
    }

    let operation = "authentication";
    let postCreated = false;

    try {
      setLoading(true);

      const user = auth.currentUser;

      if (!user) {
        alert(t("postLoginAgain"));
        return;
      }

      // Start language detection alongside the profile read so a slow
      // detector does not delay media selection or upload. Detection is
      // best-effort and never blocks publishing when unavailable.
      const defaultDetectedLanguage = {
        code: "en",
        language: "English",
        confidence: 0,
      };
      const languageDetectionTask = cleanPostText
        ? detectLanguage(cleanPostText).catch((languageError) => {
            console.warn("Inclura Post Language Detection Warning:", languageError);
            return defaultDetectedLanguage;
          })
        : Promise.resolve(defaultDetectedLanguage);

      // 1. Load the author's existing profile while detection runs.
      operation = "profile read";

      const userRef = doc(db, "users", user.uid);
      const userSnap = await getDoc(userRef);

      const profile = userSnap.exists()
        ? userSnap.data()
        : {};

      const userName = getProfileName(profile, user);

      if (!userName) {
        alert(
          t("postProfileNameMissing")
        );
        return;
      }

      // 3. Upload media through the authenticated Inclura backend.
      // Cloudinary receives the file directly; Firebase Storage is not used.
      let imageUrl = "";
      let videoUrl = "";
      let imagePublicId = "";
      let videoPublicId = "";
      let captionsUrl = "";

      if (imageFile) {
        operation = "image upload";
        setPublishingStage("image");
        const uploadedImage = await uploadPostMedia(imageFile, "post", user);
        imageUrl = uploadedImage.secureUrl;
        imagePublicId = uploadedImage.publicId;
      }

      if (videoFile) {
        operation = "video upload";
        setPublishingStage("video");
        const uploadedVideo = await uploadPostMedia(videoFile, "post", user);
        videoUrl = uploadedVideo.secureUrl;
        videoPublicId = uploadedVideo.publicId;
      }

      if (captionsFile) {
        operation = "captions upload";
        setPublishingStage("captions");
        const uploadedCaptions = await uploadPostMedia(captionsFile, "post", user);
        captionsUrl = uploadedCaptions.secureUrl;
      }

      // Resolve language detection after media uploads so it runs in parallel
      // with the upload rather than holding the publishing flow at the start.
      operation = "language detection";
      const detectionResult = await languageDetectionTask;
      const detectedLanguage = typeof detectionResult === "string"
        ? { ...defaultDetectedLanguage, code: detectionResult }
        : { ...defaultDetectedLanguage, ...(detectionResult || {}) };
      const originalLanguage = normalizeLanguageCode(
        detectedLanguage?.code || "en"
      );

      // 4. Prepare the existing verification fields.
      operation = "post preparation";

      const badgeType = profile?.badgeType || "";

      // 5. Create the Firestore post.
      operation = "post creation";
      setPublishingStage("saving");

      const createdPost = await addDoc(
        collection(db, "posts"),
        {
          text: cleanPostText,

          language: originalLanguage,
          originalLanguage,
          translatedText: {},

          category,

          userId: user.uid,
          userName,

          profilePhoto:
            profile?.profilePhoto ||
            profile?.photoURL ||
            "",

          role: profile?.role || "user",
          accessibilityNeeds:
            Array.isArray(profile?.accessibilityNeeds)
              ? profile.accessibilityNeeds
              : [],

          accessibilityTags: [
            ...selectedAccessibilityTags,
          ],

          verified: profile?.verified || false,
          badgeType,

          premium: profile?.premium || false,
          premiumTier: profile?.premiumTier || "",

          imageUrl,
          imageAlt: imageFile ? imageAlt.trim().slice(0, 300) : "",
          videoUrl,
          imagePublicId,
          videoPublicId,
          captionsUrl,
          captionsLanguage,
          captionsLabel: t("feed.captions"),
          mediaProvider: imageUrl || videoUrl ? "cloudinary" : "",

          likes: [],
          comments: [],

          reactions: {
            "👍": 0,
            "❤️": 0,
            "😂": 0,
            "😊": 0,
            "😮": 0,
            "😢": 0,
            "👏": 0,
            "👎": 0,
          },

          userReactions: {},
          creatorScore: 0,
          commentCount: 0,
          crossPosts: 0,
          saveCount: 0,

          createdAt: serverTimestamp(),
        }
      );

      postCreated = true;

      // 6. Record creator activity separately from publishing.
      //    A slow scoring service must never keep a saved post spinning.
      const scoringTask = videoFile
        ? addVideoPost(user.uid, createdPost.id)
        : addTextPost(user.uid, createdPost.id);

      scoringTask.catch((scoreError) => {
        console.error(
          "Inclura Creator Scoring Error:",
          {
            operation: "creator scoring",
            postId: createdPost.id,
            userId: user.uid,
            error: scoreError,
          }
        );
      });

      // 7. Reset the form as soon as the post is saved.
      setPostText("");
      setImageFile(null);
      setImageAlt("");
      setVideoFile(null);
      setCaptionsFile(null);
      setSelectedAccessibilityTags([]);

      if (imageInputRef.current) {
        imageInputRef.current.value = "";
      }

      if (videoInputRef.current) {
        videoInputRef.current.value = "";
      }
      if (captionsInputRef.current) {
        captionsInputRef.current.value = "";
      }

      setPublishingStage("");
      alert(t("postCreated"));
    } catch (error) {
      console.error(
        "Inclura Create Post Error:",
        {
          operation,
          postCreated,
          error,
          code: error?.code || "unknown",
          message: getErrorMessage(error),
        }
      );

      if (postCreated) {
        alert(
          `${t("postFollowupFailed")} ${operation}.`
        );
      } else {
        alert(
          `${t("postUnableToComplete")} ${operation}: ${getErrorMessage(error)}`
        );
      }
    } finally {
      setPublishingStage("");
      setLoading(false);
    }
  }

  function handleImageSelect(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert(t("postImageUnsupported"));
      event.target.value = "";
      return;
    }

    if (file.size > MAX_IMAGE_SIZE) {
      alert(t("postImageTooLarge"));
      event.target.value = "";
      return;
    }

    setImageFile(file);
    setImageAlt("");
    setVideoFile(null);
    setCaptionsFile(null);
    if (captionsInputRef.current) captionsInputRef.current.value = "";

    if (videoInputRef.current) {
      videoInputRef.current.value = "";
    }
  }

  function handleVideoSelect(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    const supportedVideoTypes = [
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (!supportedVideoTypes.includes(file.type)) {
      alert(t("postVideoUnsupported"));
      event.target.value = "";
      return;
    }

    if (file.size > MAX_VIDEO_SIZE) {
      alert(t("postVideoTooLarge"));
      event.target.value = "";
      return;
    }

    setVideoFile(file);
    setImageFile(null);
    setCaptionsFile(null);
    if (captionsInputRef.current) captionsInputRef.current.value = "";

    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
  }

  function handleCaptionsSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!/\.vtt$/i.test(file.name) || !["text/vtt", "text/plain"].includes(file.type)) {
      alert(t("postCaptionsUnsupported"));
      event.target.value = "";
      return;
    }

    if (file.size > MAX_CAPTIONS_SIZE) {
      alert(t("postCaptionsTooLarge"));
      event.target.value = "";
      return;
    }

    setCaptionsFile(file);
  }

  function toggleAccessibilityTag(tag) {
    setSelectedAccessibilityTags((currentTags) =>
      currentTags.includes(tag)
        ? currentTags.filter((item) => item !== tag)
        : [...currentTags, tag]
    );
  }

  return (
    <div
      style={{
        background: "#0f172a",
        padding: "20px",
        borderRadius: "20px",
        marginBottom: "24px",
        color: "white",
      }}
    >
      <h3 style={{ marginBottom: "16px" }}>
        ✍ {t("createPost")}
      </h3>

      <textarea
        value={postText}
        onChange={(event) => setPostText(event.target.value)}
        placeholder={t("postPlaceholder")}
        aria-label={t("postTextLabel")}
        disabled={loading}
        style={{
          width: "100%",
          minHeight: "120px",
          borderRadius: "14px",
          border: "1px solid #334155",
          background: "#1e293b",
          color: "white",
          padding: "14px",
          resize: "vertical",
          boxSizing: "border-box",
        }}
      />

      {imageFile && (
        <div
          style={{ marginTop: "14px", color: "#38bdf8" }}
          role="status"
        >
          📷 {imageFile.name}
        </div>
      )}

      {imageFile && (
        <div style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
          <label htmlFor="inclura-post-image-alt" style={{ fontWeight: 700, color: "#e2e8f0" }}>
            {t("postImageAltLabel")}
          </label>
          <textarea
            id="inclura-post-image-alt"
            value={imageAlt}
            onChange={(event) => setImageAlt(event.target.value.slice(0, 300))}
            maxLength={300}
            minLength={5}
            rows={3}
            required
            disabled={loading}
            aria-describedby="inclura-post-image-alt-help"
            style={{ width: "100%", boxSizing: "border-box", minHeight: "84px", padding: "12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit", lineHeight: 1.5 }}
          />
          <p id="inclura-post-image-alt-help" style={{ margin: 0, color: "#cbd5e1", fontSize: "12px" }}>
            {t("postImageAltHelp", { defaultValue: "Describe the important visual information; avoid repeating the post text." })}
          </p>
        </div>
      )}

      {videoFile && (
        <div
          style={{ marginTop: "10px", color: "#38bdf8" }}
          role="status"
        >
          🎥 {videoFile.name}
        </div>
      )}

      {captionsFile && (
        <div style={{ marginTop: "10px", color: "#99f6e4" }} role="status">
          {t("feed.captions")}: {captionsFile.name}
        </div>
      )}

      {captionsFile && (
        <label style={{ display: "grid", gap: "6px", marginTop: "10px", color: "#e2e8f0", maxWidth: "320px" }}>
          <span>{t("postCaptionsLanguage")}</span>
          <select
            value={captionsLanguage}
            onChange={(event) => setCaptionsLanguage(event.target.value)}
            aria-label={t("postCaptionsLanguage")}
            style={{ minHeight: "44px", padding: "10px", borderRadius: "10px", background: "#020617", color: "#fff", border: "1px solid #64748b", font: "inherit" }}
          >
            {SUPPORTED_LANGUAGES.map((languageOption) => (
              <option key={languageOption.code} value={languageOption.code}>
                {languageOption.nativeName}
              </option>
            ))}
          </select>
        </label>
      )}

      <div
        style={{
          display: "flex",
          gap: "10px",
          marginTop: "14px",
          flexWrap: "wrap",
        }}
      >
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          aria-label={t("postCategory")}
          disabled={loading}
          style={{
            padding: "10px",
            borderRadius: "12px",
            border: "none",
          }}
        >
          <option value="General">{t("postCategory.general")}</option>
          <option value="Accessibility">{t("postCategory.accessibility")}</option>
          <option value="Care-Gig">{t("postCategory.careGig")}</option>
          <option value="Opportunity">{t("postCategory.opportunity")}</option>
          <option value="Mentorship">{t("postCategory.mentorship")}</option>
          <option value="Marketplace">{t("postCategory.marketplace")}</option>
        </select>

        <button
          type="button"
          style={actionBtn}
          onClick={() => imageInputRef.current?.click()}
          disabled={loading}
        >
          📷 {t("postPhoto")}
        </button>

        <button
          type="button"
          style={actionBtn}
          onClick={() => videoInputRef.current?.click()}
          disabled={loading}
        >
          🎥 {t("postVideo")}
        </button>

        {videoFile && (
          <button
            type="button"
            style={actionBtn}
            onClick={() => captionsInputRef.current?.click()}
            disabled={loading}
            aria-label={t("postCaptionsChoose")}
          >
            {t("postCaptionsChoose")}
          </button>
        )}

        <button
          type="button"
          style={actionBtn}
          onClick={() =>
            setShowAccessibilityOptions((visible) => !visible)
          }
          aria-expanded={showAccessibilityOptions}
          disabled={loading}
        >
          ♿ {t("accessibilityOptions")}
        </button>
      </div>

      {showAccessibilityOptions && (
        <fieldset
          style={{
            marginTop: "14px",
            padding: "14px",
            border: "1px solid #334155",
            borderRadius: "12px",
          }}
        >
          <legend>{t("postAccessibilityTags")}</legend>

          <p style={{ fontSize: "13px", color: "#cbd5e1" }}>
            {t("postAccessibilityHelp")}
          </p>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            {ACCESSIBILITY_TAGS.map((tag) => (
              <label
                key={tag}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  cursor: loading ? "default" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedAccessibilityTags.includes(tag)}
                  onChange={() => toggleAccessibilityTag(tag)}
                  disabled={loading}
                />
                {t(ACCESSIBILITY_TAG_LABELS[tag])}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <input
        type="file"
        accept="image/*"
        ref={imageInputRef}
        onChange={handleImageSelect}
        style={{ display: "none" }}
        disabled={loading}
        aria-label={t("postChoosePhoto")}
      />

      <input
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        ref={videoInputRef}
        onChange={handleVideoSelect}
        style={{ display: "none" }}
        disabled={loading}
        aria-label={t("postChooseVideo")}
      />

      <input
        type="file"
        accept=".vtt,text/vtt"
        ref={captionsInputRef}
        onChange={handleCaptionsSelect}
        style={{ display: "none" }}
        disabled={loading || !videoFile}
        aria-label={t("postCaptionsChoose")}
      />

      {loading && (
        <p role="status" aria-live="polite" style={{ margin: "14px 0 0", color: "#bae6fd", fontSize: "14px" }}>
          {t("postPosting")} {publishingStage === "image" ? t("postPhoto") : publishingStage === "video" ? t("postVideo") : publishingStage === "captions" ? t("feed.captions") : publishingStage === "saving" ? t("postPublish") : ""}
        </p>
      )}

      <button
        type="button"
        onClick={handlePost}
        disabled={loading}
        style={{
          marginTop: "16px",
          background: "#38bdf8",
          border: "none",
          color: "white",
          padding: "12px 18px",
          borderRadius: "12px",
          cursor: loading ? "wait" : "pointer",
          fontWeight: "bold",
          opacity: loading ? 0.7 : 1,
        }}
      >
        {loading ? t("postPosting") : t("postPublish")}
      </button>
    </div>
  );
}

const actionBtn = {
  background: "#1e293b",
  border: "1px solid #334155",
  color: "white",
  padding: "10px 14px",
  borderRadius: "12px",
  cursor: "pointer",
};

export default CreatePost;
