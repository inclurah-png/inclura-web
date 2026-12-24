import { useEffect, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";

const PUSH_VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || "";

const Gallery = lazy(() => import("./pages/Gallery"));
const ResponderIncidentReport = lazy(() => import("./pages/ResponderIncidentReport"));
const FamilyEmergencyDashboard = lazy(() => import("./pages/FamilyEmergencyDashboard"));
const FamilyEmergencyTimeline = lazy(() => import("./pages/FamilyEmergencyTimeline"));
const FamilyEmergencyMap = lazy(() => import("./pages/FamilyEmergencyMap"));
const FamilyEmergencyNotifications = lazy(() => import("./pages/FamilyEmergencyNotifications"));
const IFSERiskPanel = lazy(() => import("./pages/IFSERiskPanel.jsx"));
const AdminAccessibilityRequests = lazy(() => import("./pages/AdminAccessibilityRequests"));
const SOSResponderDashboard = lazy(() => import("./pages/SOSResponderDashboard"));
import { Routes, Route, Navigate, useLocation } from "react-router-dom";

import ProtectedRoute from "./components/ProtectedRoute";
import CreatorRoute from "./components/CreatorRoute";
import AdvertiserRoute from "./components/AdvertiserRoute";
import EnterpriseRoute from "./components/EnterpriseRoute";
import AdminRoute from "./components/AdminRoute";
const OwnerBootstrap = lazy(() => import("./pages/OwnerBootstrap"));
import RouteErrorBoundary from "./components/RouteErrorBoundary";
import AccessibilityButton from "./components/AccessibilityButton";

const Home = lazy(() => import("./pages/Home"));
const AboutInclura = lazy(() => import("./pages/AboutInclura"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsAndConditions = lazy(() => import("./pages/TermsAndConditions"));
const ContactInclura = lazy(() => import("./pages/ContactInclura"));
const CommunityAlerts = lazy(() => import("./pages/CommunityAlerts"));
const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));

// Warm the small public authentication routes while visitors read the homepage.
// This keeps the first tap on Log in / Sign up from waiting for a route download.
function preloadPublicAuthRoutes() {
  return Promise.all([
    import("./pages/Login"),
    import("./pages/Signup"),
  ]).catch((error) => {
    console.warn("Inclura could not prefetch public authentication pages:", error);
  });
}
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Profile = lazy(() => import("./pages/Profile"));
const EditProfile = lazy(() => import("./pages/EditProfile"));
const UserProfile = lazy(() => import("./pages/UserProfile"));
const Messages = lazy(() => import("./pages/Messages"));
const Notifications = lazy(() => import("./pages/Notifications"));
const SavedPosts = lazy(() => import("./pages/SavedPosts"));
const Search = lazy(() => import("./pages/Search"));
const Wallet = lazy(() => import("./pages/Wallet"));
const DigitalServices = lazy(() => import("./pages/DigitalServices"));
const Marketplace = lazy(() => import("./pages/Marketplace"));
const ReelsSystem = lazy(() => import("./pages/ReelsSystem"));
const CreateReelPage = lazy(() => import("./pages/CreateReelPage"));
const AccessibilityHub = lazy(() => import("./pages/AccessibilityHub"));
const OpportunitiesHub = lazy(() => import("./pages/OpportunitiesHub"));
const OpportunityDetails = lazy(() => import("./pages/OpportunityDetails"));
const CareGigs = lazy(() => import("./pages/CareGigs"));
const CareRequestPage = lazy(() => import("./pages/CareRequestPage"));
const MentorHub = lazy(() => import("./pages/MentorHub"));
const PostPage = lazy(() => import("./pages/PostPage"));
const SharedPostPage = lazy(() => import("./pages/SharedPostPage"));
const CrossPost = lazy(() => import("./pages/CrossPost"));
const SocialConnections = lazy(() => import("./pages/SocialConnections"));
const VerificationCenter = lazy(() => import("./pages/VerificationCenter"));
const VerificationApplication = lazy(() => import("./pages/VerificationApplication"));
const VerificationDocuments = lazy(() => import("./pages/VerificationDocuments"));
const VerificationPaymentEngine = lazy(() => import("./pages/VerificationPaymentEngine"));
const VerificationStatus = lazy(() => import("./pages/VerificationStatus"));
const CreatorMonetization = lazy(() => import("./pages/CreatorMonetization"));
const CreatorAnalytics = lazy(() => import("./pages/CreatorAnalytics"));
const MyCreatorActivity = lazy(() => import("./pages/MyCreatorActivity"));
const CreatorEarnings = lazy(() => import("./pages/CreatorEarnings"));
const AdvertiserDashboard = lazy(() => import("./pages/AdvertiserDashboard"));
const AdManager = lazy(() => import("./pages/AdManager"));
const Enterprise = lazy(() => import("./pages/Enterprise"));
const EnterpriseAds = lazy(() => import("./pages/EnterpriseAds"));
const EnterpriseCampaignManager = lazy(() => import("./pages/EnterpriseCampaignManager"));
const EnterpriseAnalytics = lazy(() => import("./pages/EnterpriseAnalytics"));
const EnterprisePartnership = lazy(() => import("./pages/EnterprisePartnership"));
const CorporatePartnership = lazy(() => import("./pages/CorporatePartnership"));
const GovernmentPartnership = lazy(() => import("./pages/GovernmentPartnership"));
const PartnershipStatus = lazy(() => import("./pages/PartnershipStatus"));
const PremiumDashboard = lazy(() => import("./pages/PremiumDashboard"));
const PremiumPayment = lazy(() => import("./pages/PremiumPayment"));
const AdminPanel = lazy(() => import("./pages/AdminPanel"));
const VerificationManager = lazy(() => import("./pages/VerificationManager"));
const VerificationRequestsManager = lazy(() => import("./pages/VerificationRequestsManager"));
const AdApprovalQueue = lazy(() => import("./pages/AdApprovalQueue"));
const UsersManagement = lazy(() => import("./pages/UsersManagement"));
const ReportsAndViolations = lazy(() => import("./pages/ReportsAndViolations"));
const PricingManager = lazy(() => import("./pages/PricingManager"));
const PlatformAnalytics = lazy(() => import("./pages/PlatformAnalytics"));
const SOS = lazy(() => import("./pages/SOS"));
const BiometricsDemoPage = lazy(() => import("./pages/BiometricsDemoPage"));
const ResponderAssignments = lazy(() => import("./pages/ResponderAssignments"));
function App() {
  const location = useLocation();
  const { t } = useTranslation();

  // Begin loading the authentication screens in idle time on the homepage.
  // The pages remain lazy-loaded on other routes to avoid increasing their cost.
  useEffect(() => {
    if (location.pathname !== "/") return undefined;

    let cancelled = false;
    let idleHandle;
    let timeoutHandle;

    const preload = () => {
      if (!cancelled) preloadPublicAuthRoutes();
    };

    if ("requestIdleCallback" in window) {
      idleHandle = window.requestIdleCallback(preload, { timeout: 1200 });
    } else {
      timeoutHandle = window.setTimeout(preload, 350);
    }

    return () => {
      cancelled = true;
      if (idleHandle !== undefined && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleHandle);
      }
      if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
    };
  }, [location.pathname]);

  function skipToMainContent(event) {
    event.preventDefault();
    const main = document.querySelector("main");
    if (!main) return;
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus();
    main.scrollIntoView({ block: "start" });
  }

  // Add a consistent skip target to whichever route is currently rendered.
  // The observer also catches lazy-loaded pages after their suspense fallback.
  useEffect(() => {
    const applyMainLandmark = () => {
      const main = document.querySelector("main");
      if (main && !main.id) main.id = "inclura-main-content";
      if (main && !main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    };
    applyMainLandmark();
    const observer = new MutationObserver(applyMainLandmark);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [location.pathname]);

  useEffect(() => {
    let active = true;

    const handleOnline = () => {
      // Emergency queue synchronization is only needed after connectivity
      // returns. Keep its Firestore implementation out of public startup.
      import("./services/satelliteSyncEngine")
        .then(({ synchronizeSatelliteQueue }) => {
          if (active) return synchronizeSatelliteQueue();
          return undefined;
        })
        .catch((error) => {
          console.warn("Inclura could not load satellite queue synchronization:", error);
        });
    };

    window.addEventListener("online", handleOnline);
    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function restorePushRegistration(user) {
      try {
        // Push is not part of public homepage startup. Load its Firebase
        // modules only for an already-authenticated user with granted consent.
        if (
          !active ||
          !user ||
          !PUSH_VAPID_KEY ||
          !("Notification" in window) ||
          Notification.permission !== "granted" ||
          !("serviceWorker" in navigator)
        ) {
          return;
        }

        const [firestore, messagingSdk, firebaseCore, firebaseData] = await Promise.all([
          import("firebase/firestore"),
          import("firebase/messaging"),
          import("./firebaseCore"),
          import("./firebaseData"),
        ]);

        if (!active || !(await messagingSdk.isSupported())) return;

        const registration = await navigator.serviceWorker.register(
          "/firebase-messaging-sw.js"
        );
        const messaging = messagingSdk.getMessaging(firebaseCore.default);
        const token = await messagingSdk.getToken(messaging, {
          vapidKey: PUSH_VAPID_KEY,
          serviceWorkerRegistration: registration,
        });

        if (!active || !token) return;

        // Reuse an existing record for this user/device instead of creating
        // another token document every time Inclura is opened.
        const matchingTokens = await firestore.getDocs(
          firestore.query(
            firestore.collection(firebaseData.db, "fcmTokens"),
            firestore.where("userId", "==", user.uid),
            firestore.where("token", "==", token)
          )
        );

        if (!active) return;

        if (!matchingTokens.empty) {
          await firestore.updateDoc(matchingTokens.docs[0].ref, {
            enabled: true,
            updatedAt: firestore.serverTimestamp(),
          });
        } else {
          await firestore.addDoc(firestore.collection(firebaseData.db, "fcmTokens"), {
            userId: user.uid,
            token,
            platform: "web",
            enabled: true,
            createdAt: firestore.serverTimestamp(),
            updatedAt: firestore.serverTimestamp(),
          });
        }
      } catch (error) {
        // Push restoration must never prevent the rest of Inclura from loading.
        console.warn("Inclura background push registration could not be restored:", error);
      }
    }

    let unsubscribe = () => {};
    Promise.all([import("firebase/auth"), import("./firebaseCore")])
      .then(([authSdk, firebaseCore]) => {
        if (!active) return;
        unsubscribe = authSdk.onAuthStateChanged(firebaseCore.auth, (user) => {
          if (user) restorePushRegistration(user);
        });
      })
      .catch((error) => {
        console.warn("Inclura could not initialise background push restoration:", error);
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <>
    <a className="inclura-skip-link" href="#inclura-main-content" onClick={skipToMainContent}>{t("accessibilitySkipToMain")}</a>
    <Suspense fallback={<main role="status" aria-live="polite" style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#020617", color: "#fff", fontSize: "18px" }}>{t("loading")}</main>}>
    <RouteErrorBoundary>
    <Routes>

      {/* ========================= */}
      {/* PUBLIC ROUTES */}
      {/* ========================= */}

      <Route
        path="/"
        element={<Home />}
      />

      <Route
        path="/community-alerts"
        element={<CommunityAlerts />}
      />

      <Route
        path="/about"
        element={<AboutInclura />}
      />
      <Route path="/refund-policy" element={<RefundPolicy />} />
      <Route path="/privacy-policy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsAndConditions />} />
      <Route path="/contact" element={<ContactInclura />} />

      <Route
        path="/login"
        element={<Login />}
      />

      <Route
        path="/signup"
        element={<Signup />}
      />

      <Route
        path="/identity/biometric-verification"
        element={
          <ProtectedRoute>
            <BiometricsDemoPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/forgot-password"
        element={<ForgotPassword />}
      />

      <Route
        path="/verify-email"
        element={<VerifyEmail />}
      />

      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <Onboarding />
          </ProtectedRoute>
        }
      />

      <Route
        path="/share/:id"
        element={<SharedPostPage />}
      />

      <Route
        path="/post/:id"
        element={
          <ProtectedRoute>
            <PostPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/crosspost/:id"
        element={
          <ProtectedRoute>
            <CrossPost />
          </ProtectedRoute>
        }
      />

      <Route
        path="/social-connections"
        element={
          <ProtectedRoute>
            <SocialConnections />
          </ProtectedRoute>
        }
      />

      {/* ========================= */}
      {/* USER ROUTES */}
      {/* ========================= */}

      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <Profile />
          </ProtectedRoute>
        }
      />

      <Route
        path="/gallery"
        element={
          <ProtectedRoute>
            <Gallery />
          </ProtectedRoute>
        }
      />

      <Route
        path="/edit-profile"
        element={
          <ProtectedRoute>
            <EditProfile />
          </ProtectedRoute>
        }
      />

      <Route
        path="/user/:userId"
        element={
          <ProtectedRoute>
            <UserProfile />
          </ProtectedRoute>
        }
      />

      <Route
        path="/messages"
        element={
          <ProtectedRoute>
            <Messages />
          </ProtectedRoute>
        }
      />

      <Route
        path="/notifications"
        element={
          <ProtectedRoute>
            <Notifications />
          </ProtectedRoute>
        }
      />

      <Route
        path="/saved-posts"
        element={
          <ProtectedRoute>
            <SavedPosts />
          </ProtectedRoute>
        }
      />

      <Route
        path="/search"
        element={
          <ProtectedRoute>
            <Search />
          </ProtectedRoute>
        }
      />

      <Route
        path="/wallet"
        element={
          <ProtectedRoute>
            <Wallet />
          </ProtectedRoute>
        }
      />

      <Route
        path="/digital-services"
        element={
          <ProtectedRoute>
            <DigitalServices />
          </ProtectedRoute>
        }
      />

      {/* Legacy money-action URLs now return to the non-custodial account activity page. */}
      <Route path="/pay-topup" element={<Navigate to="/wallet" replace />} />
      <Route path="/withdraw" element={<Navigate to="/wallet" replace />} />
      <Route path="/transfer" element={<Navigate to="/wallet" replace />} />
      <Route path="/transactions" element={<Navigate to="/wallet" replace />} />

      <Route
        path="/marketplace"
        element={
          <ProtectedRoute>
            <Marketplace />
          </ProtectedRoute>
        }
      />

      <Route
        path="/reels-system"
        element={
          <ProtectedRoute>
            <ReelsSystem />
          </ProtectedRoute>
        }
      />

      <Route
        path="/create-reel"
        element={
          <ProtectedRoute>
            <CreateReelPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/accessibility"
        element={<AccessibilityHub />}
      />

      <Route
        path="/opportunities"
        element={
          <ProtectedRoute>
            <OpportunitiesHub />
          </ProtectedRoute>
        }
      />

      <Route
        path="/opportunity/:id"
        element={
          <ProtectedRoute>
            <OpportunityDetails />
          </ProtectedRoute>
        }
      />

      <Route
        path="/care-gigs"
        element={
          <ProtectedRoute>
            <CareGigs />
          </ProtectedRoute>
        }
      />

<Route
  path="/care-gigs/request"
  element={
    <ProtectedRoute>
      <CareRequestPage />
    </ProtectedRoute>
  }
/>

      <Route
        path="/mentor-hub"
        element={
          <ProtectedRoute>
            <MentorHub />
          </ProtectedRoute>
        }
      />

      {/* ========================= */}
      {/* VERIFICATION SYSTEM */}
      {/* ========================= */}

      <Route
        path="/verification-center"
        element={
          <ProtectedRoute>
            <VerificationCenter />
          </ProtectedRoute>
        }
      />

      <Route
        path="/verification-application"
        element={
          <ProtectedRoute>
            <VerificationApplication />
          </ProtectedRoute>
        }
      />

      <Route
        path="/verification-documents"
        element={
          <ProtectedRoute>
            <VerificationDocuments />
          </ProtectedRoute>
        }
      />

      <Route
        path="/verification-payment"
        element={
          <ProtectedRoute>
            <VerificationPaymentEngine />
          </ProtectedRoute>
        }
      />

      <Route
        path="/verification-status"
        element={
          <ProtectedRoute>
            <VerificationStatus />
          </ProtectedRoute>
        }
      />

      <Route
        path="/enterprise-partnership"
        element={
          <ProtectedRoute>
            <EnterprisePartnership />
          </ProtectedRoute>
        }
      />

      <Route
        path="/corporate-partnership"
        element={
          <ProtectedRoute>
            <CorporatePartnership />
          </ProtectedRoute>
        }
      />

      <Route
        path="/partnership-status/:type/:id"
        element={
          <ProtectedRoute>
            <PartnershipStatus />
          </ProtectedRoute>
        }
      />

      <Route
        path="/government-partnership"
        element={
          <ProtectedRoute>
            <GovernmentPartnership />
          </ProtectedRoute>
        }
      />

      {/* ========================= */}
      {/* CREATOR */}
      {/* ========================= */}

      <Route
        path="/creator-monetization"
        element={
          <ProtectedRoute>
            <CreatorMonetization />
          </ProtectedRoute>
        }
      />

      <Route
        path="/my-creator-activity"
        element={
          <ProtectedRoute>
            <MyCreatorActivity />
          </ProtectedRoute>
        }
      />

      <Route
        path="/creator-analytics"
        element={
          <AdminRoute>
            <CreatorAnalytics />
          </AdminRoute>
        }
      />

      <Route
        path="/creator-earnings"
        element={
          <CreatorRoute>
            <CreatorEarnings />
          </CreatorRoute>
        }
      />

      {/* ========================= */}
      {/* ADVERTISER */}
      {/* ========================= */}

      <Route
        path="/advertiser-dashboard"
        element={
          <AdvertiserRoute>
            <AdvertiserDashboard />
          </AdvertiserRoute>
        }
      />

      <Route
        path="/ad-manager"
        element={
          <AdvertiserRoute>
            <AdManager />
          </AdvertiserRoute>
        }
      />

      {/* ========================= */}
      {/* ENTERPRISE */}
      {/* ========================= */}

      <Route
        path="/enterprise"
        element={
          <EnterpriseRoute>
            <Enterprise />
          </EnterpriseRoute>
        }
      />

      <Route
        path="/enterprise-ads"
        element={
          <EnterpriseRoute>
            <EnterpriseAds />
          </EnterpriseRoute>
        }
      />

      <Route
        path="/enterprise-campaigns"
        element={
          <EnterpriseRoute>
            <EnterpriseCampaignManager />
          </EnterpriseRoute>
        }
      />

      <Route
        path="/enterprise-analytics"
        element={
          <EnterpriseRoute>
            <EnterpriseAnalytics />
          </EnterpriseRoute>
        }
      />

      {/* ========================= */}
      {/* PREMIUM */}
      {/* ========================= */}

      <Route
        path="/premium-dashboard"
        element={
          <ProtectedRoute>
            <PremiumDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/premium-payment"
        element={
          <ProtectedRoute>
            <PremiumPayment />
          </ProtectedRoute>
        }
      />

      {/* ========================= */}
      {/* ADMIN */}
      {/* ========================= */}

      <Route
        path="/owner-bootstrap"
        element={<OwnerBootstrap />}
      />

      <Route
        path="/admin"
        element={
          <AdminRoute>
            <AdminPanel />
          </AdminRoute>
        }
      />

      <Route
        path="/admin/accessibility-requests"
        element={
          <AdminRoute>
            <AdminAccessibilityRequests />
          </AdminRoute>
        }
      />

      <Route
        path="/verification-manager"
        element={
          <AdminRoute>
            <VerificationManager />
          </AdminRoute>
        }
      />

      <Route
        path="/verification-requests"
        element={
          <AdminRoute>
            <VerificationRequestsManager />
          </AdminRoute>
        }
      />

      <Route
        path="/ad-approval"
        element={
          <AdminRoute>
            <AdApprovalQueue />
          </AdminRoute>
        }
      />

      <Route
        path="/users-management"
        element={
          <AdminRoute>
            <UsersManagement />
          </AdminRoute>
        }
      />

      <Route
        path="/reports-violations"
        element={
          <AdminRoute>
            <ReportsAndViolations />
          </AdminRoute>
        }
      />

      <Route
        path="/pricing-manager"
        element={
          <AdminRoute>
            <PricingManager />
          </AdminRoute>
        }
      />

      <Route
        path="/platform-analytics"
        element={
          <AdminRoute>
            <PlatformAnalytics />
          </AdminRoute>
        }
      />

      <Route
        path="/admin/ifse-risk"
        element={
          <AdminRoute>
            <IFSERiskPanel />
          </AdminRoute>
        }
      />

      <Route
        path="/sos-responder"
        element={
          <AdminRoute>
            <SOSResponderDashboard />
          </AdminRoute>
        }
      />

      <Route
        path="/responder-assignments"
        element={
          <AdminRoute>
            <ResponderAssignments />
          </AdminRoute>
        }
      />

      <Route
        path="/family-emergency-dashboard"
        element={
          <AdminRoute>
            <FamilyEmergencyDashboard />
          </AdminRoute>
        }
      />

      <Route
        path="/family-emergency-timeline"
        element={
          <AdminRoute>
            <FamilyEmergencyTimeline />
          </AdminRoute>
        }
      />

      <Route
        path="/family-emergency-map"
        element={
          <AdminRoute>
            <FamilyEmergencyMap />
          </AdminRoute>
        }
      />

      <Route
        path="/family-emergency-notifications"
        element={
          <AdminRoute>
            <FamilyEmergencyNotifications />
          </AdminRoute>
        }
      />

      {/* ========================= */}
      {/* SOS */}
      {/* ========================= */}

      <Route
        path="/sos"
        element={
          <ProtectedRoute>
            <SOS />
          </ProtectedRoute>
        }
      />

    </Routes>
    <AccessibilityButton />
    </RouteErrorBoundary>
    </Suspense>
    </>
  );
}

export default App;
