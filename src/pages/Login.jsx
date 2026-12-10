import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import LanguageSelector from "../components/LanguageSelector";

import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
} from "firebase/auth";

import {
  auth,
  googleProvider,
  authPersistenceReady,
} from "../firebaseCore";

import {
  useNavigate,
  Link,
} from "react-router-dom";

import {
  getAuthErrorInfo,
} from "../services/authErrorMessages";

// =======================================================
// IFSE Identity Backend
// =======================================================

const IFSE_IDENTITY_URL =
  "https://inclura-ifse-backend.onrender.com/api/identity";

// =======================================================
// Base64URL → ArrayBuffer
// =======================================================

function base64UrlToArrayBuffer(value) {
  const padding =
    "=".repeat((4 - (value.length % 4)) % 4);

  const base64 =
    value
      .replace(/-/g, "+")
      .replace(/_/g, "/") +
    padding;

  const binary = window.atob(base64);

  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes.buffer;
}

// =======================================================
// ArrayBuffer → Base64URL
// =======================================================

function arrayBufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);

  let binary = "";

  for (let index = 0; index < bytes.length; index++) {
    binary += String.fromCharCode(bytes[index]);
  }

  return window
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

// =======================================================
// WebAuthn Credential → JSON
// =======================================================

function serializeAssertion(credential) {
  const response = credential.response;

  return {
    id: credential.id,

    rawId: arrayBufferToBase64Url(
      credential.rawId
    ),

    type: credential.type,

    response: {
      authenticatorData:
        arrayBufferToBase64Url(
          response.authenticatorData
        ),

      clientDataJSON:
        arrayBufferToBase64Url(
          response.clientDataJSON
        ),

      signature:
        arrayBufferToBase64Url(
          response.signature
        ),

      userHandle: response.userHandle
        ? arrayBufferToBase64Url(
            response.userHandle
          )
        : null,
    },

    clientExtensionResults:
      credential.getClientExtensionResults
        ? credential.getClientExtensionResults()
        : {},
  };
}

// =======================================================
// Login Component
// =======================================================

function Login() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);

  const [error, setError] = useState(null);

  const [
    passkeyLoading,
    setPasskeyLoading,
  ] = useState(false);


  // Complete Google sign-in after Firebase returns from its redirect.
  useEffect(() => {
    let active = true;

    authPersistenceReady
      .then(() => getRedirectResult(auth))
      .then((result) => {
        if (active && result?.user) {
          navigate("/profile");
        }
      })
      .catch((redirectError) => {
        console.error(
          "Google Redirect Login Error:",
          redirectError
        );
        if (active) {
          setError(
            getAuthErrorInfo(redirectError, i18n.language)
          );
        }
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  // =====================================================
  // Email / Password Login
  // =====================================================

  async function handleLogin() {
    const cleanEmail = email.trim();

    if (!cleanEmail || !password) {
      setError({
        code: "missing",
        message:
          t("loginCredentialsError"),
        retryable: false,
      });
      return;
    }

    setError(null);

    try {
      setLoading(true);

      // Complete local-session persistence before starting email sign-in.
      await authPersistenceReady;
      await signInWithEmailAndPassword(auth, cleanEmail, password);

      navigate("/profile");

    } catch (loginError) {
      console.error(
        "Email Login Error:",
        loginError
      );

      console.error(
        "Firebase Error Code:",
        loginError.code
      );

      console.error(
        "Firebase Error Message:",
        loginError.message
      );

      setError(
        getAuthErrorInfo(loginError)
      );

    } finally {
      setLoading(false);
    }
  }

  // =====================================================
  // Google Login
  // =====================================================

  async function handleGoogleLogin() {
    setError(null);

    try {
      setLoading(true);
      await authPersistenceReady;

      // Android and other mobile browsers use redirect because
      // popup windows may be blocked or fail to open in embedded browsers.
      const isMobileBrowser =
        /Android|iPhone|iPad|iPod/i.test(
          navigator.userAgent
        );

      if (isMobileBrowser) {
        await signInWithRedirect(
          auth,
          googleProvider
        );
        return;
      }

      await signInWithPopup(
        auth,
        googleProvider
      );

      navigate("/profile");

    } catch (googleError) {
      console.error(
        "Google Login Error:",
        googleError
      );

      console.error(
        "Code:",
        googleError.code
      );

      console.error(
        "Message:",
        googleError.message
      );

      setError(
        getAuthErrorInfo(googleError, i18n.language)
      );

    } finally {
      setLoading(false);
    }
  }

  // =====================================================
  // IFSE Passkey Authentication
  // =====================================================

  async function handlePasskeyLogin() {
    try {
      setPasskeyLoading(true);

      // WebAuthn availability

      if (
        !window.PublicKeyCredential ||
        !navigator.credentials
      ) {
        throw new Error(
          t("passkeyUnsupported")
        );
      }

      // Email is required

      const cleanEmail = email.trim();

      if (!cleanEmail) {
        throw new Error(
          t("passkeyEmailRequired")
        );
      }

      // Ask IFSE for authentication options

      const optionsResponse = await fetch(
        `${IFSE_IDENTITY_URL}/authentication/options`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
            email: cleanEmail,
          }),
        }
      );

      const optionsResult =
        await optionsResponse.json();

      if (
        !optionsResponse.ok ||
        optionsResult.success === false
      ) {
        throw new Error(
          optionsResult.message ||
          "IFSE could not create authentication options."
        );
      }

      // Convert WebAuthn options

      const options =
        optionsResult.optionsJSON;

      if (!options) {
        throw new Error(
          "IFSE did not return WebAuthn authentication options."
        );
      }

      const publicKey = {
        ...options,

        challenge:
          base64UrlToArrayBuffer(
            options.challenge
          ),

        allowCredentials:
          Array.isArray(options.allowCredentials)
            ? options.allowCredentials.map(
                (credential) => ({
                  ...credential,

                  id:
                    base64UrlToArrayBuffer(
                      credential.id
                    ),
                })
              )
            : undefined,
      };

      // Browser performs passkey authentication

      const credential =
        await navigator.credentials.get({
          publicKey,
        });

      if (!credential) {
        throw new Error(
          "No passkey credential was returned."
        );
      }

      // Serialize WebAuthn response

      const authenticationResponse =
        serializeAssertion(credential);

      // Verify through IFSE

      const verifyResponse = await fetch(
        `${IFSE_IDENTITY_URL}/authentication/verify`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
            email: cleanEmail,

            challengeId:
              optionsResult.challengeId,

            credentialId:
              credential.id,

            authenticationResponse,
          }),
        }
      );

      const verifyResult =
        await verifyResponse.json();

      if (
        !verifyResponse.ok ||
        verifyResult.success === false
      ) {
        throw new Error(
          verifyResult.message ||
          "IFSE passkey verification failed."
        );
      }

      if (
        verifyResult.authenticated !== true ||
        typeof verifyResult.customToken !== "string" ||
        !verifyResult.customToken
      ) {
        throw new Error(
          "Passkey authentication was not confirmed by Firebase."
        );
      }

      // Complete configured persistence before establishing the Firebase Auth session.
      await authPersistenceReady;
      await signInWithCustomToken(auth, verifyResult.customToken);

      navigate("/profile");

    } catch (error) {
      console.error(
        "IFSE Passkey Login Error:",
        error
      );

      setError(
        getAuthErrorInfo(error)
      );

    } finally {
      setPasskeyLoading(false);
    }
  }

  // =====================================================
  // UI
  // =====================================================

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#020617",
        color: "white",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        padding: "24px",
      }}
    >
      <div style={{ position: "fixed", top: "12px", right: "12px", zIndex: 10000 }}>
        <LanguageSelector />
      </div>

      <div
        style={{
          width: "100%",
          maxWidth: "420px",
          background: "#0f172a",
          padding: "32px",
          borderRadius: "24px",
          boxSizing: "border-box",
        }}
      >
        <h1
          style={{
            marginBottom: "10px",
          }}
        >
          {t("welcomeBack")} 👋
        </h1>

        <p
          style={{
            color: "#94a3b8",
            marginBottom: "24px",
          }}
        >
          {t("slogan")}
        </p>

        {/* Login error */}

        {error && (
          <div
            role="alert"
            style={{
              background: "#450a0a",
              border:
                "1px solid #7f1d1d",
              color: "#fecaca",
              padding: "12px 14px",
              borderRadius: "12px",
              marginBottom: "16px",
              fontSize: "14px",
              lineHeight: "1.45",
            }}
          >
            <div>{error.message}</div>

            <div
              style={{
                display: "flex",
                gap: "12px",
                marginTop: "8px",
                flexWrap: "wrap",
              }}
            >
              {error.code ===
                "auth/invalid-credential" && (
                <Link
                  to="/forgot-password"
                  style={{
                    color: "#fca5a5",
                    fontWeight: "700",
                  }}
                >
                  {t("resetPassword", "Reset your password")}
                </Link>
              )}

              {error.retryable && (
                <button
                  type="button"
                  onClick={handleLogin}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#fca5a5",
                    fontWeight: "700",
                    cursor: "pointer",
                    padding: 0,
                    fontSize: "14px",
                  }}
                >
                  {t("tryAgain", "Try again")}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Google */}

        <button
          onClick={handleGoogleLogin}
          disabled={loading || passkeyLoading}
          style={{
            width: "100%",
            padding: "14px",
            borderRadius: "12px",
            border: "none",
            background: "white",
            color: "#111827",
            fontWeight: "700",
            marginBottom: "12px",
            cursor: "pointer",
          }}
        >
          {loading ? t("connectingToGoogle", "Connecting to Google...") : t("continueWithGoogle")}
        </button>

        {/* Passkey */}

        <button
          onClick={handlePasskeyLogin}
          disabled={loading || passkeyLoading}
          style={{
            width: "100%",
            padding: "14px",
            borderRadius: "12px",
            border: "1px solid #38bdf8",
            background: "#0c4a6e",
            color: "white",
            fontWeight: "700",
            marginBottom: "20px",
            cursor: "pointer",
          }}
        >
          {passkeyLoading
            ? t("checkingPasskey", "Checking Passkey...")
            : t("signInWithPasskey", "Sign in with Passkey 🔐")}
        </button>

        {/* Divider */}

        <div
          style={{
            textAlign: "center",
            marginBottom: "20px",
            color: "#64748b",
          }}
        >
          {t("or", "OR")}
        </div>

        {/* Email */}

        <input
          type="email"
          placeholder={t("email")}
          value={email}
          onChange={(e) =>
            setEmail(e.target.value)
          }
          style={inputStyle}
        />

        {/* Password */}

        <input
          type="password"
          placeholder={t("password")}
          value={password}
          onChange={(e) =>
            setPassword(e.target.value)
          }
          style={inputStyle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleLogin();
            }
          }}
        />

        {/* Email Login */}

        <button
          onClick={handleLogin}
          disabled={loading || passkeyLoading}
          style={{
            width: "100%",
            padding: "14px",
            borderRadius: "12px",
            border: "none",
            background: "#38bdf8",
            color: "white",
            fontWeight: "700",
            cursor: "pointer",
            marginTop: "10px",
          }}
        >
          {loading
            ? t("signingIn", "Signing In...")
            : t("login")}
        </button>

        {/* Forgot Password */}

        <p
          style={{
            textAlign: "center",
            marginTop: "20px",
          }}
        >
          <Link
            to="/forgot-password"
            style={{
              color: "#38bdf8",
            }}
          >
            {t("forgotPassword", "Forgot Password?")}
          </Link>
        </p>

        {/* Sign Up */}

        <p
          style={{
            textAlign: "center",
            marginTop: "16px",
            color: "#94a3b8",
          }}
        >
          <Link
            to="/signup"
            style={{
              color: "#38bdf8",
            }}
          >
            {t("signup")}
          </Link>
        </p>

        <p style={{ textAlign: "center", marginTop: "16px" }}>
          <Link to="/accessibility" style={{ color: "#99f6e4", fontWeight: 700 }}>
            ♿ {t("accessibilityHub")}
          </Link>
        </p>

      </div>
    </div>
  );
}

// =======================================================
// Input Style
// =======================================================

const inputStyle = {
  width: "100%",
  padding: "14px",
  borderRadius: "12px",
  border: "1px solid #334155",
  background: "#1e293b",
  color: "white",
  marginBottom: "14px",
  boxSizing: "border-box",
};

// =======================================================
// Export
// =======================================================

export default Login;
