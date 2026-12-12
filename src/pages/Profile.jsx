import { useEffect, useRef, useState } from "react";

import { sendNotification } from "../utils/notificationHelper";
import DashboardLayout from "../components/DashboardLayout";
import ProfileHeader from "../components/ProfileHeader";
import ProfileGallery from "../components/ProfileGallery";
import DashboardStats from "../components/DashboardStats";
import CommunityHighlights from "../components/CommunityHighlights";
import CreatePost from "../components/CreatePost";
import Feed from "../components/Feed";
import Rightbar from "../components/Rightbar";
import StoriesSection from "../components/StoriesSection";

import {
  getVerificationBadge,
  getPremiumBadge,
  getVerificationMetadata,
} from "../config/verificationTypes";

import {
  migrateVerificationId,
} from "../config/verificationMigration";

import { auth, db } from "../firebase";

import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

function Profile() {
  const [profile, setProfile] = useState(null);
  const [postCount, setPostCount] = useState(0);
  const premiumNoticeHandled = useRef(null);
  const memberDirectorySyncKey = useRef("");

  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return undefined;

    const userRef = doc(db, "users", user.uid);
    const postsQuery = query(
      collection(db, "posts"),
      where("userId", "==", user.uid)
    );

    const stopProfile = onSnapshot(
      userRef,
      async (snapshot) => {
        if (!snapshot.exists()) {
          setProfile({});
          return;
        }

        const data = snapshot.data() || {};
        setProfile(data);

        // AuthContext owns the opted-in member-directory projection.
        // Keep this page focused on displaying profile data; do not publish
        // a second copy of the same directory record here.

        const expiryValue = data.premiumExpiryDate;
        const expiryDate = expiryValue && typeof expiryValue.toDate === "function"
          ? expiryValue.toDate()
          : expiryValue
            ? new Date(expiryValue)
            : null;

        if (!expiryDate || Number.isNaN(expiryDate.getTime())) return;

        const expiryKey = expiryDate.getTime();
        const daysLeft = Math.ceil(
          (expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
        );

        if (
          daysLeft <= 7 &&
          daysLeft > 0 &&
          premiumNoticeHandled.current !== expiryKey
        ) {
          premiumNoticeHandled.current = expiryKey;
          try {
            await sendNotification({
              receiverId: user.uid,
              senderId: "system",
              type: "premium",
              text: "Your premium subscription expires in " + daysLeft + " days",
            });
          } catch (error) {
            console.warn("Premium expiry notification failed:", error);
          }
        }

        // Expired subscriptions are deactivated by the trusted IFSE sweeper.

      },
      (error) => {
        console.error("Live profile loading failed:", error);
      }
    );

    const stopPosts = onSnapshot(
      postsQuery,
      (snapshot) => setPostCount(snapshot.size),
      (error) => {
        console.error("Live post count loading failed:", error);
      }
    );

    return () => {
      stopProfile();
      stopPosts();
    };
  }, []);

  return (
    <DashboardLayout>
      <main className="inclura-profile-content">
      <ProfileHeader profile={profile} />

      <ProfileGallery userId={auth.currentUser?.uid} isOwner showUploader showGallery={false} />

      <DashboardStats profile={profile ? { ...profile, postCount } : null} />

      <CommunityHighlights />

      <StoriesSection />

      <CreatePost />

      <Feed profile={profile} />

      <Rightbar />
      </main>
    </DashboardLayout>
  );
}

export default Profile;
