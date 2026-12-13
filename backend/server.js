// =======================================================
// Inclura Fortress Security Engine (IFSE)
// Identity Backend Server
// Production Foundation
// =======================================================

import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import passkeyRoutes from "./src/routes/passkeyRoutes.js";
import mediaRoutes from "./src/routes/mediaRoutes.js";
import advertisementsRoutes from "./src/routes/advertisementsRoutes.js";
import advertisingPackageRoutes from "./src/routes/advertisingPackageRoutes.js";
import adminAdvertisementModerationRoutes from "./src/routes/adminAdvertisementModerationRoutes.js";
import emergencyRoutes from "./src/routes/emergencyRoutes.js";
import sosNotificationRoutes from "./src/routes/sosNotificationRoutes.js";
import textbeeWebhookRoutes from "./src/routes/textbeeWebhookRoutes.js";
import paymentRoutes from "./src/routes/paymentRoutes.js";
import adminVerificationRoutes from "./src/routes/adminVerificationRoutes.js";
import ownerBootstrapRoutes from "./src/routes/ownerBootstrapRoutes.js";
import communitySuggestionRoutes from "./src/routes/communitySuggestionRoutes.js";

import {
  startSOSNotificationSweeper,
} from "./src/services/sosNotificationSweeper.js";
import { startPremiumExpirySweeper } from "./src/services/premiumExpirySweeper.js";
import { startAdvertisementProjectionExpirySweeper } from "./src/services/advertisementProjectionExpirySweeper.js";
import { generatePlatformAnalytics } from "./src/services/platformAnalytics.js";


import {
  initializeFirebaseAdmin,
  firestore,
  auth,
} from "./src/config/firebaseAdmin.js";

import {
  validateEnvironment,
  environment,
} from "./src/config/environment.js";

// =======================================================
// Environment
// =======================================================

dotenv.config();

validateEnvironment();

initializeFirebaseAdmin();

// =======================================================
// Express Application
// =======================================================

const app = express();

// Render terminates TLS at one trusted reverse-proxy hop. This lets
// req.ip identify the client for the IFSE passkey rate limiter.
app.set("trust proxy", 1);

// =======================================================
// Configuration
// =======================================================

const PORT =
  process.env.PORT || 5000;

// =======================================================
// CORS
// =======================================================

// Comma separated list. Defaults preserve the existing production
// origins and allow local Vite development.
const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGINS ||
  "https://inclura-web.pages.dev,https://fix-auth-payment-security.inclura-web.pages.dev,https://inclura-prod-90734.web.app,http://localhost:5173,http://localhost:4173"
)
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin header (server-to-server,
      // curl, health checks) are allowed.
      const cloudflarePreviewOrigin =
        /^https:\/\/[a-z0-9-]+\.inclura-web\.pages\.dev$/i.test(origin || "") &&
        origin !== "https://inclura-web.pages.dev";

      if (!origin || ALLOWED_ORIGINS.includes(origin) || cloudflarePreviewOrigin) {
        return callback(null, true);
      }

      return callback(null, false);
    },

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
    ],

    credentials: false,
  })
);

// =======================================================
// TextBee signed webhook — raw body must be parsed before JSON.
// =======================================================

app.use("/api/integrations/textbee", textbeeWebhookRoutes);

// =======================================================
// JSON Body Parser
// =======================================================
//
// IMPORTANT:
// This allows Express to read JSON sent by Login.jsx.
//
// Without this middleware:
// req.body can be undefined.
//
// That was preventing the email from reaching
// authenticationOptionsService().
//

app.use(
  express.json({
    limit: "1mb",
  })
);

// =======================================================
// URL-Encoded Body Parser
// =======================================================

app.use(
  express.urlencoded({
    extended: true,
    limit: "1mb",
  })
);

// =======================================================
// OPTIONS / CORS Preflight
// =======================================================

app.options(
  "*",
  cors()
);

// =======================================================
// Health Check
// =======================================================

app.get(
  ["/", "/health"],
  (req, res) => {

    res.status(200).json({

      platform:
        "Inclura",

      service:
        "IFSE Identity Backend",

      version:
        "1.0.0",

      status:
        "Running",

      timestamp:
        new Date().toISOString(),

    });

  }
);

// =======================================================
// API Status
// =======================================================

app.get(
  "/api/status",
  (req, res) => {

    res.status(200).json({

      success:
        true,

      backend:
        "Identity Backend",

      securityEngine:
        "IFSE",

      environment:
        process.env.NODE_ENV ||
        "development",

      uptime:
        process.uptime(),

      timestamp:
        new Date().toISOString(),

    });

  }
);

// =======================================================
// Administrator-only Platform Analytics
// =======================================================

app.post("/api/analytics/platform", async (req, res) => {
  try {
    const authorization = req.headers.authorization || "";
    const match = authorization.match(/^Bearer (.+)$/i);
    if (!match) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const decoded = await auth().verifyIdToken(match[1], true);
    if (decoded.email_verified !== true || decoded.admin !== true) {
      return res.status(403).json({ success: false, message: "A verified administrator account is required." });
    }
    const adminRecord = await auth().getUser(decoded.uid);
    if (adminRecord.disabled) {
      return res.status(403).json({ success: false, message: "This administrator account is disabled." });
    }

    const database = firestore();
    const report = await generatePlatformAnalytics({
      db: database,
      now: new Date(),
    });
    await database.collection("executiveReports").doc("current").set(report, { merge: true });
    return res.status(200).json({
      success: true,
      report: { ...report, generatedAt: report.generatedAt.toISOString() },
    });
  } catch (error) {
    console.error("Platform analytics generation failed:", error);
    return res.status(500).json({ success: false, message: "Platform analytics could not be generated." });
  }
});

// =======================================================
// Protected Media Upload Routes
// =======================================================

app.use("/api/media", mediaRoutes);
app.use("/api/advertisements", advertisementsRoutes);
app.use("/api/advertising-packages", advertisingPackageRoutes);
app.use("/api/admin/advertisements", adminAdvertisementModerationRoutes);

// No Inclura wallet, funding, withdrawal or transfer API is exposed.

// =======================================================
// IFSE Identity Routes
// =======================================================

app.use(
  "/api/identity",
  passkeyRoutes
);

// Server-side Flutterwave verification and entitlement activation.
app.use("/api/payments", paymentRoutes);
app.use("/api/admin/bootstrap", ownerBootstrapRoutes);
app.use("/api/admin", adminVerificationRoutes);
app.use("/api/community", communitySuggestionRoutes);

// =======================================================
// Emergency SOS Notification Routes
// =======================================================
//
// Automatic, one-way notification. No administrator action is
// required or possible.

app.use(
  "/api/emergency",
  emergencyRoutes
);

// URL used by the SOS page for automatic trusted-contact SMS
// and email dispatch.
app.use(
  "/api/sos-notifications",
  sosNotificationRoutes
);

// =======================================================
// 404 Handler
// =======================================================

app.use(
  (req, res) => {

    res.status(404).json({

      success:
        false,

      message:
        "Endpoint not found.",

    });

  }
);

// =======================================================
// Global Error Handler
// =======================================================

app.use(
  (
    error,
    req,
    res,
    next
  ) => {

    console.error(
      "IFSE Backend Error:",
      error
    );

    res.status(500).json({

      success:
        false,

      message:
        "Internal server error.",

    });

  }
);

// =======================================================
// Start Server
// =======================================================

app.listen(
  PORT,
  () => {

    console.log("");

    console.log(
      "===================================="
    );

    console.log(
      " Inclura IFSE Identity Backend"
    );

    console.log(
      "===================================="
    );

    console.log(
      ` Server Running : ${PORT}`
    );

    console.log(
      ` Environment : ${
        process.env.NODE_ENV ||
        "development"
      }`
    );

    console.log(
      " JSON Body Parser : Enabled"
    );

    console.log(
      "===================================="
    );

    // Automatic SOS notification retry loop. Independent of
    // any administrator being online.
    startSOSNotificationSweeper();
    startPremiumExpirySweeper();
    startAdvertisementProjectionExpirySweeper();

  }
);
