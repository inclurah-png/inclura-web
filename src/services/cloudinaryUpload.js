import { auth } from "../firebase";

const previewHostname = window.location.hostname.toLowerCase();
const isCloudflarePreview = previewHostname.endsWith(".inclura-web.pages.dev") && previewHostname !== "inclura-web.pages.dev";
const IFSE_API_BASE = (
  isCloudflarePreview
    ? "https://inclura-ifse-pr93-staging.onrender.com"
    : (import.meta.env.VITE_IFSE_API_BASE || "https://inclura-ifse-backend.onrender.com")
).replace(/\\/+$/, "");

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const ALLOWED_VERIFICATION_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
]);

function uploadToCloudinaryWithProgress(url, formData, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.timeout = 120000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      let data = {};
      try { data = JSON.parse(request.responseText || "{}"); } catch { /* handled below */ }
      if (request.status >= 200 && request.status < 300) resolve(data);
      else reject(new Error((data.error && data.error.message) || "Cloudinary upload failed (HTTP " + request.status + ")."));
    };
    request.onerror = () => reject(new Error("Network connection interrupted during upload."));
    request.ontimeout = () => reject(new Error("Image upload timed out after 2 minutes. Choose a smaller image or retry on a stronger connection."));
    request.onabort = () => reject(new Error("Image upload was cancelled."));
    request.send(formData);
  });
}

async function uploadImageToCloudinary(file, category, maxSize, sizeMessage, onProgress = () => {}) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Please log in again before uploading media.");
  }

  if (!ALLOWED_IMAGE_TYPES.has(file?.type)) {
    throw new Error("Choose a JPEG, PNG, WebP, GIF, or AVIF image.");
  }

  if (!file.size || file.size > maxSize) {
    throw new Error(sizeMessage);
  }

  const token = await user.getIdToken();
  const signingResponse = await fetch(
    `${IFSE_API_BASE}/api/media/sign-upload`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        category,
        mimeType: file.type,
      }),
    }
  );

  const signingData = await signingResponse.json().catch(() => ({}));
  if (!signingResponse.ok || !signingData.success) {
    throw new Error(
      signingData.message || "The server could not authorize this media upload."
    );
  }

  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", signingData.apiKey);
  formData.append("timestamp", signingData.params.timestamp);
  formData.append("folder", signingData.params.folder);
  formData.append("public_id", signingData.params.public_id);
  formData.append("overwrite", signingData.params.overwrite);
  formData.append("type", signingData.params.type);
  formData.append("unique_filename", signingData.params.unique_filename);
  formData.append("use_filename", signingData.params.use_filename);
  formData.append("signature", signingData.signature);

  const uploadData = await uploadToCloudinaryWithProgress(signingData.uploadUrl, formData, onProgress);
  if (!uploadData.secure_url) {
    console.error("Cloudinary media upload response:", uploadData);
    throw new Error(uploadData.error?.message || "Cloudinary could not complete the media upload.");
  }
  return uploadData.secure_url;
}

export function uploadProfilePhotoToCloudinary(file) {
  return uploadImageToCloudinary(
    file,
    "profilePhoto",
    5 * 1024 * 1024,
    "Please choose an image smaller than 5 MB."
  );
}

export async function uploadAdvertisementMediaToCloudinary(file, onProgress = () => {}) {
  const image = ALLOWED_IMAGE_TYPES.has(file?.type);
  const video = STORY_VIDEO_TYPES.has(file?.type);
  if (!image && !video) {
    throw new Error("Choose a JPEG, PNG, WebP, GIF, AVIF, MP4, WebM or MOV creative.");
  }
  const maxSize = image ? 5 * 1024 * 1024 : 50 * 1024 * 1024;
  if (!file?.size || file.size > maxSize) {
    throw new Error(image ? "Advertisement images must be 5 MB or smaller." : "Advertisement videos must be 50 MB or smaller.");
  }
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again before uploading an advertisement.");
  const token = await user.getIdToken();
  const signingResponse = await fetch(`${IFSE_API_BASE}/api/media/sign-upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "advertisement", mimeType: file.type, fileSize: file.size }),
  });
  const signingData = await signingResponse.json().catch(() => ({}));
  if (!signingResponse.ok || !signingData.success || !signingData.uploadUrl || !signingData.params || !signingData.signature) {
    throw new Error(signingData.message || "The server could not authorize this advertisement upload.");
  }
  const formData = new FormData();
  formData.append("file", file);
  Object.entries(signingData.params).forEach(([key, value]) => formData.append(key, String(value)));
  formData.append("api_key", signingData.apiKey);
  formData.append("signature", signingData.signature);
  const uploaded = await uploadToCloudinaryWithProgress(signingData.uploadUrl, formData, onProgress);
  if (!uploaded.secure_url) throw new Error(uploaded.error?.message || "Cloudinary could not complete the advertisement upload.");
  return { secureUrl: uploaded.secure_url, resourceType: uploaded.resource_type || signingData.resourceType };
}

export function uploadStoryImageToCloudinary(file) {
  return uploadImageToCloudinary(
    file,
    "story",
    10 * 1024 * 1024,
    "Please choose an image smaller than 10 MB."
  );
}
const STORY_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);

export async function uploadStoryMediaToCloudinary(file, onProgress = () => {}) {
  if (ALLOWED_IMAGE_TYPES.has(file?.type)) {
    return {
      secureUrl: await uploadImageToCloudinary(file, "story", 10 * 1024 * 1024, "Please choose an image smaller than 10 MB.", onProgress),
      resourceType: "image",
    };
  }
  if (!STORY_VIDEO_TYPES.has(file?.type)) throw new Error("Choose a supported image or video file.");
  if (!file.size || file.size > 50 * 1024 * 1024) throw new Error("Please choose a video smaller than 50 MB.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please log in again before uploading media.");
  const token = await user.getIdToken(true);
  const response = await fetch(IFSE_API_BASE + "/api/media/sign-upload", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "story", mimeType: file.type }),
  });
  const signing = await response.json().catch(() => ({}));
  if (!response.ok || !signing.success || !signing.uploadUrl || !signing.params || !signing.signature) {
    throw new Error(signing.message || "The server could not authorize this Story video upload.");
  }
  const form = new FormData();
  form.append("file", file);
  Object.entries(signing.params).forEach(([key, value]) => form.append(key, String(value)));
  form.append("api_key", signing.apiKey);
  form.append("signature", signing.signature);
  const result = await uploadToCloudinaryWithProgress(signing.uploadUrl, form, onProgress);
  if (!result.secure_url) throw new Error((result.error && result.error.message) || "Cloudinary could not complete the Story video upload.");
  return { secureUrl: result.secure_url, resourceType: "video" };
}

export async function uploadVerificationDocumentToCloudinary(file) {
  if (!ALLOWED_VERIFICATION_TYPES.has(file?.type)) {
    throw new Error("Only PDF, JPG, JPEG and PNG files are allowed.");
  }

  if (!file?.size || file.size > 10 * 1024 * 1024) {
    throw new Error("Document size must not exceed 10 MB.");
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please log in again before uploading verification documents.");
  }

  const token = await user.getIdToken();
  const signingResponse = await fetch(
    `${IFSE_API_BASE}/api/media/sign-upload`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        category: "verificationDocument",
        mimeType: file.type,
        fileSize: file.size,
      }),
    }
  );

  const signingData = await signingResponse.json().catch(() => ({}));
  if (!signingResponse.ok || !signingData.success) {
    throw new Error(
      signingData.message ||
        "The server could not authorize this verification document upload."
    );
  }

  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", signingData.apiKey);
  formData.append("timestamp", signingData.params.timestamp);
  formData.append("folder", signingData.params.folder);
  formData.append("public_id", signingData.params.public_id);
  formData.append("overwrite", signingData.params.overwrite);
  formData.append("type", signingData.params.type);
  formData.append("unique_filename", signingData.params.unique_filename);
  formData.append("use_filename", signingData.params.use_filename);
  formData.append("signature", signingData.signature);

  const uploadResponse = await fetch(signingData.uploadUrl, {
    method: "POST",
    body: formData,
  });

  const uploadData = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok || !uploadData.public_id) {
    console.error("Cloudinary verification document upload response:", uploadData);
    throw new Error(
      uploadData.error?.message ||
        "Cloudinary could not complete the verification document upload."
    );
  }

  return {
    publicId: uploadData.public_id,
    resourceType: uploadData.resource_type || signingData.resourceType,
    assetId: uploadData.asset_id || "",
    originalFilename: uploadData.original_filename || file.name,
  };
}


export async function uploadPartnershipContract(type, partnershipId, file) {
  if (!["enterprise", "corporate", "government"].includes(type)) {
    throw new Error("Invalid partnership type.");
  }
  if (!file || !["application/pdf", "image/jpeg", "image/jpg", "image/png"].includes(file.type)) {
    throw new Error("Upload a signed contract as PDF, JPG or PNG.");
  }
  if (!file.size || file.size > 10 * 1024 * 1024) {
    throw new Error("The signed contract must not exceed 10 MB.");
  }
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again before uploading the contract.");
  const token = await user.getIdToken();
  const signingResponse = await fetch(IFSE_API_BASE + "/api/media/sign-upload", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "partnershipContract", mimeType: file.type, fileSize: file.size }),
  });
  const signingData = await signingResponse.json().catch(() => ({}));
  if (!signingResponse.ok || !signingData.success) {
    throw new Error(signingData.message || "The server could not authorize the private contract upload.");
  }
  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", signingData.apiKey);
  Object.entries(signingData.params || {}).forEach(([key, value]) => formData.append(key, String(value)));
  formData.append("signature", signingData.signature);
  const uploadResponse = await fetch(signingData.uploadUrl, { method: "POST", body: formData });
  const uploaded = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok || !uploaded.public_id || !uploaded.asset_id) {
    throw new Error(uploaded.error?.message || "Cloud storage could not complete the private contract upload.");
  }
  const submitResponse = await fetch(IFSE_API_BASE + "/api/media/partnership-contract", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      partnershipType: type,
      partnershipId,
      publicId: uploaded.public_id,
      assetId: uploaded.asset_id,
      resourceType: uploaded.resource_type || signingData.resourceType,
      fileType: file.type,
      fileName: file.name,
      fileSize: file.size,
    }),
  });
  const result = await submitResponse.json().catch(() => ({}));
  if (!submitResponse.ok || !result.success) {
    throw new Error(result.message || "The contract could not be attached to this partnership application.");
  }
  return result;
}


export async function getPartnershipContractAccess(type, partnershipId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to access the contract.");
  const token = await user.getIdToken();
  const response = await fetch(IFSE_API_BASE + "/api/media/partnership-contract-access", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ partnershipType: type, partnershipId }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.downloadUrl) {
    throw new Error(data.message || "Unable to authorize private contract access.");
  }
  return data;
}

export async function getVerificationDocumentAccess(verificationId, publicId) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please log in again to access verification documents.");
  }

  const token = await user.getIdToken();
  const response = await fetch(
    `${IFSE_API_BASE}/api/media/verification-document-access`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ verificationId, publicId }),
    }
  );

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.downloadUrl) {
    throw new Error(data.message || "Unable to authorize this document.");
  }

  return data;
}

const GALLERY_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const GALLERY_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);

export async function uploadProfileGalleryMedia(file, onProgress = () => {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in before uploading gallery media.");
  const isImage = GALLERY_IMAGE_TYPES.has(file?.type);
  const isVideo = GALLERY_VIDEO_TYPES.has(file?.type);
  if (!isImage && !isVideo) throw new Error("Choose a JPEG, PNG, WebP, GIF, AVIF, MP4, WebM or QuickTime file.");
  const maxSize = isImage ? 5 * 1024 * 1024 : 30 * 1024 * 1024;
  if (!file.size || file.size > maxSize) throw new Error(isImage ? "Images must be 5 MB or smaller." : "Videos must be 30 MB or smaller.");

  // The backend signs the upload, but the large media file goes directly from
  // the browser to Cloudinary instead of being buffered by the Render service.
  // Force-refresh the Firebase ID token before the IFSE signing request.
  // The dashboard can remain open with a cached token that the backend rejects.
  const token = await user.getIdToken(true);
  const signingResponse = await fetch(`${IFSE_API_BASE}/api/media/sign-upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "profileGallery", mimeType: file.type }),
  });
  const signing = await signingResponse.json().catch(() => ({}));
  if (!signingResponse.ok || !signing.success || !signing.uploadUrl || !signing.params || !signing.signature) {
    throw new Error(signing.message || "The server could not authorize this gallery upload.");
  }

  const form = new FormData();
  form.append("file", file);
  Object.entries(signing.params).forEach(([key, value]) => form.append(key, String(value)));
  form.append("api_key", signing.apiKey);
  form.append("signature", signing.signature);

  const uploaded = await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", signing.uploadUrl);
    request.timeout = 240000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      let data = {};
      try { data = JSON.parse(request.responseText || "{}"); } catch { /* handled below */ }
      if (request.status >= 200 && request.status < 300 && data.secure_url && data.public_id) {
        resolve(data);
      } else {
        reject(new Error(data.error?.message || "Cloud storage could not complete the gallery upload."));
      }
    };
    request.onerror = () => reject(new Error("Network connection interrupted. Please try again on a stable connection."));
    request.ontimeout = () => reject(new Error("The upload took too long. Try a smaller video or a stronger connection."));
    request.onabort = () => reject(new Error("The upload was cancelled."));
    request.send(form);
  });

  return {
    secureUrl: uploaded.secure_url,
    publicId: uploaded.public_id,
    resourceType: uploaded.resource_type || (isVideo ? "video" : "image"),
  };
}

export async function deleteProfileGalleryMedia(itemId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in before removing gallery media.");
  const token = await user.getIdToken(true);
  const response = await fetch(`${IFSE_API_BASE}/api/media/profile-gallery-delete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ itemId }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "The gallery media could not be deleted.");
}
