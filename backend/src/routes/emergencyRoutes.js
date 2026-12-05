// =======================================================
// Inclura Fortress Security Engine (IFSE)
// Emergency Notification Routes
// =======================================================

import express from "express";

import {
  notificationStatus,
  previewSOSNotificationRecipients,
  notifySOS,
  testSOSNotification,
} from "../controllers/emergencyController.js";

import { requireFirebaseUser, requireRegisteredFirebaseUser } from "../middleware/firebaseAuth.js";

const router = express.Router();

// Safe diagnostics: booleans and provider names only.
router.get("/notification-status", notificationStatus);

// Read-only recipient preview; no notification is sent.
router.get("/sos/:emergencyId/recipients-preview", requireFirebaseUser, requireRegisteredFirebaseUser, previewSOSNotificationRecipients);

// Automatic SOS notification. No administrator approval step.
router.post("/sos/:emergencyId/notify", requireFirebaseUser, requireRegisteredFirebaseUser, notifySOS);

// Verification endpoint: test recipients only, dry run by default.
router.post("/notification-test", requireFirebaseUser, requireRegisteredFirebaseUser, testSOSNotification);

export default router;
