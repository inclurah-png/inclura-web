import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import DashboardLayout from "../components/DashboardLayout";

import { auth, db } from "../firebase";

import {
  doc,
  getDoc,
  updateDoc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";

import { VERIFICATION_PLANS } from "../config";
import { SUPPORTED_LANGUAGES } from "../config/languages";
import { getMemberDirectoryConsentCopy } from "../translation/memberDirectoryConsent";

function normalizeOnboardingLanguage(value) {
  const requested = String(value || "en").trim().toLowerCase();
  const match = SUPPORTED_LANGUAGES.find((language) =>
    [language.code, language.name, language.nativeName].some(
      (candidate) => candidate.toLowerCase() === requested
    )
  );
  return match?.code || "en";
}

function Onboarding() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const memberDirectoryConsent = getMemberDirectoryConsentCopy(i18n.resolvedLanguage || i18n.language);

  const categories = useMemo(
    () => Object.keys(VERIFICATION_PLANS),
    []
  );

  const availableAccessibilityNeeds = [
    { value: "Screen Reader", label: t("screenReader") },
    { value: "Braille", label: t("braille") },
    { value: "Large Text", label: t("largeText") },
    { value: "High Contrast", label: t("highContrast") },
    { value: "Voice Navigation", label: t("voiceNavigation") },
    { value: "Keyboard Navigation", label: t("keyboardNavigation") },
    { value: "Captions", label: t("captions") },
    { value: "Sign Language", label: t("signLanguage") },
    { value: "Color Blind Support", label: t("colorBlindSupport") },
  ];

  const [accountType, setAccountType] =
    useState("individual");

  const [verificationCategory, setVerificationCategory] =
    useState(categories[0]);

  const [bio, setBio] =
    useState("");

  const [location, setLocation] =
    useState("");

  const [memberDirectoryDiscoverable, setMemberDirectoryDiscoverable] =
    useState(false);

  const [language, setLanguage] =
    useState(normalizeOnboardingLanguage(i18n.language));

  const [interests, setInterests] =
    useState([]);

  const [organizationName, setOrganizationName] =
    useState("");

  const [website, setWebsite] =
    useState("");

  const [phoneNumber, setPhoneNumber] =
    useState("");

  const [groupName, setGroupName] =
    useState("");

  const [groupDescription, setGroupDescription] =
    useState("");

  const [groupCategory, setGroupCategory] =
    useState("Community");

  const [
    accessibilityNeeds,
    setAccessibilityNeeds,
  ] = useState([]);

  useEffect(() => {
    loadUser();
  }, []);
    async function loadUser() {
    const user = auth.currentUser;

    if (!user) return;

    try {
      const snap = await getDoc(
        doc(db, "users", user.uid)
      );

      if (!snap.exists()) return;

      const data = snap.data();

      setAccountType(
        data.accountType || "individual"
      );

      setVerificationCategory(
        data.verificationCategory ||
          categories[0]
      );

      setBio(data.bio || "");

      setLocation(
        data.location || ""
      );

      setMemberDirectoryDiscoverable(
        data.memberDirectoryDiscoverable === true
      );

      const savedLanguageCode = normalizeOnboardingLanguage(data.language || data.preferredLanguage || i18n.language);
      setLanguage(savedLanguageCode);

      if (i18n.language !== savedLanguageCode) {
        await i18n.changeLanguage(savedLanguageCode);
      }

      setInterests(
        data.interests || []
      );

      setOrganizationName(
        data.organizationName || ""
      );

      setWebsite(
        data.website || ""
      );

      setPhoneNumber(
        data.phoneNumber || ""
      );

      setGroupName(
        data.groupName || ""
      );

      setGroupDescription(
        data.groupDescription || ""
      );

      setGroupCategory(
        data.groupCategory ||
          "Community"
      );

      setAccessibilityNeeds(
        data.accessibilityNeeds || []
      );
    } catch (error) {
      console.error(error);
    }
  }

  function toggleAccessibilityNeed(
    need
  ) {
    setAccessibilityNeeds(
      (previous) => {
        if (
          previous.includes(need)
        ) {
          return previous.filter(
            (item) =>
              item !== need
          );
        }

        return [
          ...previous,
          need,
        ];
      }
    );
  }

  async function finishOnboarding() {
    try {
      const user =
        auth.currentUser;

      if (!user) return;

      await updateDoc(
        doc(
          db,
          "users",
          user.uid
        ),
        {
          accountType,
          verificationCategory,
          bio,
          location,
          language,
          preferredLanguage: language,
          interests,
          organizationName,
          website,
          phoneNumber,
          groupName,
          groupDescription,
          groupCategory,
          accessibilityNeeds,
          memberDirectoryDiscoverable,
          onboardingCompleted: true,
          updatedAt:
            serverTimestamp(),
        }
      );

      // Publish only when the member explicitly opts in; otherwise remove any old listing.
      try {
        if (memberDirectoryDiscoverable) {
          const profileSnapshot = await getDoc(doc(db, "users", user.uid));
          const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
          const fullName = typeof profile.fullName === "string" ? profile.fullName.trim() : (user.displayName || "").trim();
          if (fullName) {
            await setDoc(doc(db, "memberDirectory", user.uid), {
              uid: user.uid, fullName, fullNameLower: fullName.toLowerCase(),
              photoURL: typeof profile.photoURL === "string" ? profile.photoURL : (user.photoURL || ""),
              location: typeof location === "string" ? location : "",
              category: typeof verificationCategory === "string" ? verificationCategory : "",
              accountType: typeof accountType === "string" ? accountType : "individual",
              bio: typeof bio === "string" ? bio : "",
              discoverable: true, updatedAt: serverTimestamp(),
            }, { merge: true });
          }
        } else {
          const { deleteDoc } = await import("firebase/firestore");
          await deleteDoc(doc(db, "memberDirectory", user.uid));
        }
      } catch (directoryError) {
        console.warn("Member directory setup failed:", directoryError);
      }

      navigate("/profile");
    } catch (error) {
      console.error(error);
      alert(t("onboarding.category.saveError"));
    }
  }

  return (
    <DashboardLayout>
      <div
        style={{
          minHeight: "100vh",
          background: "#020617",
          color: "white",
          padding: "24px",
        }}
      >
                <h1
          style={{
            fontSize: "40px",
            marginBottom: "12px",
          }}
        >
          {t("onboarding.welcome")}
        </h1>

        <p
          style={{
            color: "#94a3b8",
            marginBottom: "30px",
          }}
        >
          {t("onboarding.intro")}
        </p>

        <h2
          style={{
            marginBottom: "16px",
          }}
        >
          {t("onboarding.verificationCategory")}
        </h2>

        <select
          value={verificationCategory}
          onChange={(e) =>
            setVerificationCategory(
              e.target.value
            )
          }
          style={inputStyle}
        >
          {categories.map((key) => (
            <option
              key={key}
              value={key}
            >
              {t(`onboarding.category.${key}`, { defaultValue: VERIFICATION_PLANS[key]?.title || key })}
            </option>
          ))}
        </select>

        <input
          type="text"
          placeholder={t("onboarding.organizationPlaceholder")}
          value={organizationName}
          onChange={(e) =>
            setOrganizationName(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <input
          type="text"
          placeholder={t("onboarding.websitePlaceholder")}
          value={website}
          onChange={(e) =>
            setWebsite(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <input
          type="text"
          placeholder={t("onboarding.phonePlaceholder")}
          value={phoneNumber}
          onChange={(e) =>
            setPhoneNumber(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <textarea
          placeholder={t("onboarding.bioPlaceholder")}
          value={bio}
          onChange={(e) =>
            setBio(
              e.target.value
            )
          }
          style={{
            ...inputStyle,
            height: "120px",
          }}
        />

        <input
          type="text"
          placeholder={t("onboarding.locationPlaceholder")}
          value={location}
          onChange={(e) =>
            setLocation(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <select
          value={language}
          onChange={(e) => {
            const selectedLanguage = normalizeOnboardingLanguage(e.target.value);
            setLanguage(selectedLanguage);
            void i18n.changeLanguage(selectedLanguage);
          }}
          style={inputStyle}
        >
          {SUPPORTED_LANGUAGES.map((supportedLanguage) => (
            <option
              key={supportedLanguage.code}
              value={supportedLanguage.code}
              lang={supportedLanguage.code}
            >
              {supportedLanguage.nativeName}
            </option>
          ))}
        </select>
                {verificationCategory ===
          "creator" && (
          <>
            <h2
              style={{
                marginTop: "30px",
                marginBottom: "16px",
              }}
            >
              {t("onboarding.creatorInfo")}
            </h2>

            <input
              type="text"
              placeholder={t("onboarding.socialLinkPlaceholder")}
              value={groupName}
              onChange={(e) =>
                setGroupName(
                  e.target.value
                )
              }
              style={inputStyle}
            />

            <textarea
              placeholder={t("onboarding.contentPlaceholder")}
              value={groupDescription}
              onChange={(e) =>
                setGroupDescription(
                  e.target.value
                )
              }
              style={{
                ...inputStyle,
                height: "120px",
              }}
            />
          </>
        )}

        {verificationCategory !==
          "creator" && (
          <>
            <h2
              style={{
                marginTop: "30px",
                marginBottom: "16px",
              }}
            >
              {t("onboarding.additionalInfo")}
            </h2>

            <textarea
              placeholder={t("onboarding.additionalPlaceholder")}
              value={groupDescription}
              onChange={(e) =>
                setGroupDescription(
                  e.target.value
                )
              }
              style={{
                ...inputStyle,
                height: "120px",
              }}
            />
          </>
        )}

        <label style={{ display: "flex", alignItems: "flex-start", gap: "12px", margin: "24px 0", lineHeight: 1.5 }}>
          <input
            type="checkbox"
            checked={memberDirectoryDiscoverable}
            onChange={(event) => setMemberDirectoryDiscoverable(event.target.checked)}
          />
          <span>
            <strong>{memberDirectoryConsent.title}</strong>
            <br />
            {memberDirectoryConsent.description}
          </span>
        </label>

        <h2
          style={{
            marginTop: "30px",
            marginBottom: "16px",
          }}
        >
          {t("accessibilityNeeds")}
        </h2>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "10px",
            marginBottom: "24px",
          }}
        >
          {availableAccessibilityNeeds.map(
            (need) => (
              <button
                key={need.value}
                type="button"
                aria-pressed={accessibilityNeeds.includes(need.value)}
                onClick={() =>
                  toggleAccessibilityNeed(
                    need.value
                  )
                }
                style={{
                  padding: "12px 18px",
                  borderRadius: "30px",
                  border:
                    accessibilityNeeds.includes(
                      need.value
                    )
                      ? "2px solid #22c55e"
                      : "1px solid #334155",
                  background:
                    accessibilityNeeds.includes(
                      need.value
                    )
                      ? "#14532d"
                      : "#1e293b",
                  color: "white",
                  cursor: "pointer",
                }}
              >
                {need.label}
              </button>
            )
          )}
        </div>
                <button
          onClick={finishOnboarding}
          style={{
            width: "100%",
            padding: "18px",
            borderRadius: "18px",
            border: "none",
            background: "#38bdf8",
            color: "white",
            fontSize: "18px",
            fontWeight: "700",
            cursor: "pointer",
            marginTop: "20px",
          }}
        >
          {t("completeOnboarding")}
        </button>
      </div>
    </DashboardLayout>
  );
}

const inputStyle = {
  width: "100%",
  padding: "16px",
  marginBottom: "16px",
  borderRadius: "14px",
  border: "1px solid #334155",
  background: "#1e293b",
  color: "white",
  boxSizing: "border-box",
};

export default Onboarding;
