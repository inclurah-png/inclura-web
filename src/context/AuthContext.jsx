import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebaseCore";

const AuthContext =
  createContext();

function isPlaceholderName(
  value
) {
  if (
    typeof value !== "string"
  ) {
    return true;
  }

  const normalized =
    value
      .trim()
      .toLowerCase();

  if (!normalized) {
    return true;
  }

  return [
    "inclura user",
    "inclura member",
    "user",
    "member",
    "friend",
  ].includes(
    normalized
  );
}

function resolveDisplayName(
  currentUser,
  profileData
) {
  const profile =
    profileData &&
    typeof profileData === "object"
      ? profileData
      : {};

  const firstName =
    typeof profile.firstName ===
    "string"
      ? profile.firstName.trim()
      : "";

  const lastName =
    typeof profile.lastName ===
    "string"
      ? profile.lastName.trim()
      : "";

  const fullNameFromParts =
    `${firstName} ${lastName}`.trim();

  if (
    fullNameFromParts &&
    !isPlaceholderName(
      fullNameFromParts
    )
  ) {
    return fullNameFromParts;
  }

  const profileFullName =
    typeof profile.fullName ===
    "string"
      ? profile.fullName.trim()
      : "";

  if (
    profileFullName &&
    !isPlaceholderName(
      profileFullName
    )
  ) {
    return profileFullName;
  }

  const profileName =
    typeof profile.name ===
    "string"
      ? profile.name.trim()
      : "";

  if (
    profileName &&
    !isPlaceholderName(
      profileName
    )
  ) {
    return profileName;
  }

  const authDisplayName =
    typeof currentUser?.displayName ===
    "string"
      ? currentUser.displayName.trim()
      : "";

  if (
    authDisplayName &&
    !isPlaceholderName(
      authDisplayName
    )
  ) {
    return authDisplayName;
  }

  const profileDisplayName =
    typeof profile.displayName ===
    "string"
      ? profile.displayName.trim()
      : "";

  if (
    profileDisplayName &&
    !isPlaceholderName(
      profileDisplayName
    )
  ) {
    return profileDisplayName;
  }

  const email =
    currentUser?.email ||
    profile.email ||
    "";

  if (email) {
    return email.split("@")[0];
  }

  return "Inclura User";
}

function buildUserProfile(
  currentUser,
  profileData = {}
) {
  if (!currentUser) {
    return null;
  }

  const firestoreProfile =
    profileData &&
    typeof profileData === "object"
      ? profileData
      : {};

  const resolvedDisplayName =
    resolveDisplayName(
      currentUser,
      firestoreProfile
    );

  return {
    ...firestoreProfile,

    uid:
      firestoreProfile.uid ||
      currentUser.uid,

    displayName:
      resolvedDisplayName,

    fullName:
      firestoreProfile.fullName ||
      resolvedDisplayName,

    email:
      firestoreProfile.email ||
      currentUser.email ||
      "",

    photoURL:
      firestoreProfile.photoURL ||
      firestoreProfile.profilePhoto ||
      currentUser.photoURL ||
      "",

    phoneNumber:
      firestoreProfile.phoneNumber ||
      currentUser.phoneNumber ||
      "",
  };
}

export function AuthProvider({
  children,
}) {
  const [user, setUser] =
    useState(null);

  const [
    userProfile,
    setUserProfile,
  ] = useState(null);

  // This state covers Firebase session restoration only.
  const [loading, setLoading] =
    useState(true);

  // Firestore profile loading must not hide public pages.
  const [
    profileLoading,
    setProfileLoading,
  ] = useState(false);

  useEffect(() => {
    let active = true;
    let authGeneration = 0;
    let unsubscribeProfile = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      const generation = ++authGeneration;

      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      setUser(currentUser);
      setLoading(false);

      if (!currentUser) {
        setUserProfile(null);
        setProfileLoading(false);
        return;
      }

      // Publish the authenticated identity immediately. Firestore is loaded
      // only for signed-in members, not for visitors viewing the homepage.
      setUserProfile(buildUserProfile(currentUser));
      setProfileLoading(true);

      Promise.all([
        import("firebase/firestore"),
        import("../firebaseData"),
      ])
        .then(([firestore, firebaseData]) => {
          if (!active || generation !== authGeneration) return;

          const profileRef = firestore.doc(
            firebaseData.db,
            "users",
            currentUser.uid
          );

          unsubscribeProfile = firestore.onSnapshot(
            profileRef,
            (profileSnap) => {
              if (!active || generation !== authGeneration) return;

              const profileData = profileSnap.exists()
                ? profileSnap.data()
                : {};

              setUserProfile(buildUserProfile(currentUser, profileData));

              // Member discovery is strictly opt-in. A missing flag means private.
              const publicName = resolveDisplayName(currentUser, profileData);
              if (profileData.memberDirectoryDiscoverable === true) {
              const publicMember = {
                uid: currentUser.uid,
                fullName: publicName,
                fullNameLower: publicName.toLowerCase(),
                photoURL:
                  profileData.photoURL ||
                  profileData.profilePhoto ||
                  currentUser.photoURL ||
                  "",
                location:
                  typeof profileData.location === "string"
                    ? profileData.location.slice(0, 250)
                    : "",
                category:
                  typeof profileData.category === "string"
                    ? profileData.category.slice(0, 100)
                    : typeof profileData.verificationCategory === "string"
                      ? profileData.verificationCategory.slice(0, 100)
                      : "",
                accountType:
                  typeof profileData.accountType === "string"
                    ? profileData.accountType.slice(0, 100)
                    : "individual",
                bio:
                  typeof profileData.bio === "string"
                    ? profileData.bio.slice(0, 1000)
                    : "",
                updatedAt: firestore.serverTimestamp(),
              };

              firestore.setDoc(
                firestore.doc(firebaseData.db, "memberDirectory", currentUser.uid),
                { ...publicMember, discoverable: true },
                { merge: true }
              ).catch((directoryError) => {
                console.warn("Member discovery profile sync failed:", directoryError);
              });
              } else {
                firestore.deleteDoc(
                  firestore.doc(firebaseData.db, "memberDirectory", currentUser.uid)
                ).catch((directoryError) => {
                  console.warn("Private member directory cleanup failed:", directoryError);
                });
              }

              setProfileLoading(false);
            },
            (error) => {
              console.warn("User profile listener error:", error);
              if (!active || generation !== authGeneration) return;
              setUserProfile(buildUserProfile(currentUser));
              setProfileLoading(false);
            }
          );
        })
        .catch((error) => {
          console.warn("User profile data could not be loaded:", error);
          if (!active || generation !== authGeneration) return;
          setUserProfile(buildUserProfile(currentUser));
          setProfileLoading(false);
        });
    }, (error) => {
      console.warn("Firebase authentication state error:", error);
      if (!active) return;
      authGeneration += 1;
      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }
      setUser(null);
      setUserProfile(null);
      setProfileLoading(false);
      setLoading(false);
    });

    return () => {
      active = false;
      authGeneration += 1;
      if (unsubscribeProfile) unsubscribeProfile();
      unsubscribeAuth();
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        loading,
        profileLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
