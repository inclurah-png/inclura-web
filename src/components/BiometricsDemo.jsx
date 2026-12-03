import React, { useEffect, useRef, useState } from "react";
import {
  DrawingUtils,
  FaceLandmarker,
  FilesetResolver,
} from "@mediapipe/tasks-vision";
import { startRegistration, startAuthentication } from "@simplewebauthn/browser";
import { useNavigate } from "react-router-dom";
import { signInWithCustomToken } from "firebase/auth";
import { auth } from "../firebase";
import { useTranslation } from "react-i18next";

const MODEL_ASSET_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm";

export default function BiometricsDemo() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const [status, setStatus] = useState(
    t("biometrics.loading")
  );

  const [passkeyStatus, setPasskeyStatus] = useState(
    t("biometrics.ready")
  );

  const [cameraReady, setCameraReady] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(true);

  // ============================================================
  // CHECK PASSKEY SUPPORT
  // ============================================================

  useEffect(() => {
    let cancelled = false;

    async function detectPasskeySupport() {
      if (
        typeof window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable !==
        "function"
      ) {
        if (!cancelled) {
          setPasskeySupported(false);

          setPasskeyStatus(
            t("biometrics.noWebAuthn")
          );
        }

        return;
      }

      try {
        const available =
          await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();

        if (!cancelled) {
          setPasskeySupported(Boolean(available));

          if (!available) {
            setPasskeyStatus(
              t("biometrics.noPlatformAuthenticator")
            );
          }
        }
      } catch (error) {
        if (!cancelled) {
          setPasskeySupported(false);

          setPasskeyStatus(
            t("biometrics.supportCheckFailed", { message: error.message })
          );
        }
      }
    }

    detectPasskeySupport();

    return () => {
      cancelled = true;
    };
  }, []);

  // ============================================================
  // MEDIAPIPE + CAMERA
  // ============================================================

  useEffect(() => {
    let animationFrameId = null;
    let cancelled = false;
    let faceLandmarker = null;

    async function initialize() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus(
          t("biometrics.cameraUnsupported")
        );

        setCameraReady(false);

        return;
      }

      try {
        // --------------------------------------------------------
        // Load MediaPipe WASM
        // --------------------------------------------------------

        const vision = await FilesetResolver.forVisionTasks(WASM_URL);

        if (cancelled) {
          return;
        }

        // --------------------------------------------------------
        // Create Face Landmarker
        // --------------------------------------------------------

        faceLandmarker = await FaceLandmarker.createFromOptions(
          vision,
          {
            baseOptions: {
              modelAssetPath: MODEL_ASSET_URL,
              delegate: "CPU",
            },

            outputFaceBlendshapes: true,

            runningMode: "VIDEO",

            numFaces: 1,
          }
        );

        if (cancelled) {
          return;
        }

        const video = videoRef.current;
        const canvas = canvasRef.current;

        if (!video || !canvas) {
          throw new Error(
            t("biometrics.cameraInitFailed")
          );
        }

        const ctx = canvas.getContext("2d");

        if (!ctx) {
          throw new Error(
            t("biometrics.canvasFailed")
          );
        }

        const drawingUtils = new DrawingUtils(ctx);

        // --------------------------------------------------------
        // Request camera
        // --------------------------------------------------------

        const stream =
          await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: "user",
            },
            audio: false,
          });

        if (cancelled) {
          stream
            .getTracks()
            .forEach((track) => track.stop());

          return;
        }

        video.srcObject = stream;

        await video.play();

        if (cancelled) {
          stream
            .getTracks()
            .forEach((track) => track.stop());

          return;
        }

        // --------------------------------------------------------
        // Set canvas dimensions
        // --------------------------------------------------------

        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;

        // --------------------------------------------------------
        // Render face landmarks
        // --------------------------------------------------------

        const render = () => {
          if (cancelled) {
            return;
          }

          if (video.readyState >= 2) {
            ctx.clearRect(
              0,
              0,
              canvas.width,
              canvas.height
            );

            ctx.drawImage(
              video,
              0,
              0,
              canvas.width,
              canvas.height
            );

            try {
              const result =
                faceLandmarker.detectForVideo(
                  video,
                  performance.now()
                );

              if (result.faceLandmarks?.length) {
                drawingUtils.drawLandmarks(
                  result.faceLandmarks[0],
                  {
                    color: "#f59e0b",
                    radius: 2,
                  }
                );
              }
            } catch (error) {
              console.error(
                "Face landmark detection error:",
                error
              );
            }
          }

          animationFrameId =
            window.requestAnimationFrame(render);
        };

        render();

        setStatus(
          t("biometrics.landmarkActive")
        );

        setCameraReady(true);
      } catch (error) {
        console.error(
          "Biometrics initialization error:",
          error
        );

        setCameraReady(false);

        if (error?.name === "NotAllowedError") {
          setStatus(
            t("biometrics.cameraDenied")
          );
        } else if (error?.name === "NotFoundError") {
          setStatus(
            t("biometrics.noCamera")
          );
        } else if (error?.name === "NotReadableError") {
          setStatus(
            t("biometrics.cameraBusy")
          );
        } else {
          setStatus(
            t("biometrics.cameraFailed", { message: error?.message || t("biometrics.unknownError") })
          );
        }
      }
    }

    initialize();

    return () => {
      cancelled = true;

      if (animationFrameId) {
        window.cancelAnimationFrame(
          animationFrameId
        );
      }

      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject
          .getTracks()
          .forEach((track) => track.stop());

        videoRef.current.srcObject = null;
      }

      if (faceLandmarker) {
        try {
          faceLandmarker.close();
        } catch (error) {
          console.warn(
            "Could not close MediaPipe FaceLandmarker:",
            error
          );
        }
      }
    };
  }, []);

  // ============================================================
  // PASSKEY REGISTRATION
  // ============================================================

  const handleRegisterPasskey = async () => {
    try {
      const user = auth.currentUser;
      if (!user || !user.email) {
        throw new Error(t("biometrics.verifiedEmailRequired"));
      }

      setPasskeyStatus(t("biometrics.connectingRegistration"));
      const idToken = await user.getIdToken();

      const response = await fetch(
        "https://inclura-ifse-backend.onrender.com/api/identity/register/options",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            fullName: user.displayName || "",
          }),
        }
      );

      const backend = await response.json().catch(() => ({}));
      if (!response.ok || !backend.success || !backend.optionsJSON || !backend.challengeId) {
        throw new Error(backend.message || `IFSE registration-options request failed (${response.status}).`);
      }

      setPasskeyStatus(t("biometrics.challengeCreated"));
      const attestation = await startRegistration({
        optionsJSON: backend.optionsJSON,
      });

      setPasskeyStatus(t("biometrics.verifyingRegistration"));
      const verifyResponse = await fetch(
        "https://inclura-ifse-backend.onrender.com/api/identity/register/verify",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            challengeId: backend.challengeId,
            response: attestation,
            deviceName: navigator.userAgent,
            platform: navigator.platform,
          }),
        }
      );

      const verification = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok || !verification.success || !verification.verified) {
        throw new Error(verification.message || `IFSE registration verification failed (${verifyResponse.status}).`);
      }

      setPasskeyStatus(t("biometrics.registrationSuccess"));
    } catch (error) {
      console.error("IFSE passkey registration error:", error);
      setPasskeyStatus(t("biometrics.registrationFailed", { message: error?.message || t("biometrics.unknownError") }));
    }
  };

  // ============================================================
  // PASSKEY AUTHENTICATION
  // ============================================================

  // This protected-page action tests passkey re-authentication. The public
  // sign-in flow for signed-out members is provided on the Inclura login page.

  const handleAuthenticatePasskey = async () => {
    try {
      if (!passkeySupported) {
        throw new Error(t("biometrics.passkeyUnavailable"));
      }

      const user = auth.currentUser;
      if (!user?.email) {
        throw new Error(t("biometrics.loginEmailRequired"));
      }

      setPasskeyStatus(t("biometrics.requestingAuthentication"));
      const optionsResponse = await fetch(
        "https://inclura-ifse-backend.onrender.com/api/identity/authentication/options",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: user.email }),
        }
      );
      const optionsResult = await optionsResponse.json().catch(() => ({}));
      if (!optionsResponse.ok || !optionsResult.success || !optionsResult.optionsJSON) {
        throw new Error(optionsResult.message || "IFSE could not create passkey authentication options.");
      }

      setPasskeyStatus(t("biometrics.completePrompt"));
      const assertion = await startAuthentication({
        optionsJSON: optionsResult.optionsJSON,
      });

      const verifyResponse = await fetch(
        "https://inclura-ifse-backend.onrender.com/api/identity/authentication/verify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: user.email,
            challengeId: optionsResult.challengeId,
            credentialId: assertion.id,
            authenticationResponse: assertion,
          }),
        }
      );
      const verifyResult = await verifyResponse.json().catch(() => ({}));
      if (
        !verifyResponse.ok ||
        verifyResult.authenticated !== true ||
        typeof verifyResult.customToken !== "string"
      ) {
        throw new Error(verifyResult.message || "IFSE could not verify this passkey.");
      }

      await signInWithCustomToken(auth, verifyResult.customToken);
      setPasskeyStatus(t("biometrics.authenticationSuccess"));
      navigate("/profile");
    } catch (error) {
      console.error("IFSE passkey authentication error:", error);
      setPasskeyStatus(t("biometrics.authenticationFailed", { message: error?.message || t("biometrics.unknownError") }));
    }
  };

  // ============================================================
  // UI
  // ============================================================

  return (
    <div
      style={{
        padding: "24px",
        maxWidth: "1100px",
        margin: "0 auto",
      }}
    >
      <h1
        style={{
          marginBottom: "8px",
        }}
      >
        {t("biometrics.pageTitle")}
      </h1>

      <p
        style={{
          color: "#64748b",
          marginBottom: "24px",
        }}
      >
        {t("biometrics.privacyNotice")}
      </p>

      <div
        style={{
          display: "grid",
          gap: "24px",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(320px, 1fr))",
          alignItems: "start",
        }}
      >
        {/* =====================================================
            FACE LANDMARKER
        ====================================================== */}

        <section
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: "16px",
            padding: "20px",
            background: "#fff",
          }}
        >
          <h2
            style={{
              marginTop: 0,
            }}
          >
{t("biometrics.localPreviewTitle")}
          </h2>

          <p
            style={{
              color: "#475569",
            }}
          >
            {status}
          </p>

          <div
            style={{
              position: "relative",
              borderRadius: "16px",
              overflow: "hidden",
              background: "#0f172a",
              minHeight: "320px",
            }}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: "block",
              }}
            />

            <canvas
              ref={canvasRef}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                pointerEvents: "none",
              }}
            />
          </div>

          <p
            style={{
              color: cameraReady
                ? "#15803d"
                : "#64748b",
              marginTop: "12px",
            }}
          >
            {cameraReady
              ? t("biometrics.cameraRunning")
              : t("biometrics.waitingCamera")}
          </p>

          <p
            style={{
              color: "#64748b",
              fontSize: "14px",
              marginTop: "8px",
            }}
          >
            {t("biometrics.cpuNote")}
          </p>
        </section>

        {/* =====================================================
            WEBAUTHN / PASSKEYS
        ====================================================== */}

        <section
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: "16px",
            padding: "20px",
            background: "#fff",
          }}
        >
          <h2
            style={{
              marginTop: 0,
            }}
          >
            WebAuthn / Passkeys
          </h2>

          <p
            style={{
              color: "#475569",
            }}
          >
            {passkeyStatus}
          </p>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            <button
              onClick={handleRegisterPasskey}
              disabled={!passkeySupported}
              style={{
                padding: "12px 16px",
                borderRadius: "10px",
                border: "none",
                background: passkeySupported
                  ? "#2563eb"
                  : "#94a3b8",
                color: "white",
                cursor: passkeySupported
                  ? "pointer"
                  : "not-allowed",
                opacity: passkeySupported
                  ? 1
                  : 0.8,
              }}
            >
              {t("biometrics.registerPasskey")}
            </button>

            <button
              onClick={handleAuthenticatePasskey}
              disabled={!passkeySupported}
              style={{
                padding: "12px 16px",
                borderRadius: "10px",
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                cursor: passkeySupported
                  ? "pointer"
                  : "not-allowed",
                opacity: passkeySupported
                  ? 1
                  : 0.8,
              }}
            >
{t("biometrics.testPasskey")}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
