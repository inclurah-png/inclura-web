import { useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";

export default function CapacitorNativeBridge() {
  const navigate = useNavigate();
  const location = useLocation();
  const locationRef = useRef(location.pathname);
  locationRef.current = location.pathname;

  useEffect(() => {
    let cancelled = false;
    const handles = [];

    async function setup() {
      let Capacitor;
      try {
        ({ Capacitor } = await import("@capacitor/core"));
      } catch (error) {
        return;
      }
      if (!Capacitor || !Capacitor.isNativePlatform || !Capacitor.isNativePlatform()) {
        return;
      }

      let AppPlugin;
      try {
        ({ App: AppPlugin } = await import("@capacitor/app"));
      } catch (error) {
        console.warn("Inclura could not load the Capacitor App plugin:", error);
        return;
      }
      if (cancelled) return;

      const backButtonHandle = await AppPlugin.addListener("backButton", ({ canGoBack }) => {
        if (canGoBack) {
          window.history.back();
        } else if (locationRef.current !== "/") {
          navigate("/", { replace: true });
        } else {
          AppPlugin.exitApp();
        }
      });
      handles.push(backButtonHandle);

      const urlOpenHandle = await AppPlugin.addListener("appUrlOpen", (event) => {
        try {
          const url = new URL(event.url);
          const path = url.pathname + url.search + url.hash;
          if (path) navigate(path);
        } catch (error) {
          console.warn("Inclura could not open deep link:", event?.url, error);
        }
      });
      handles.push(urlOpenHandle);

      const stateChangeHandle = await AppPlugin.addListener("appStateChange", ({ isActive }) => {
        if (isActive) {
          window.dispatchEvent(new Event("online"));
        }
      });
      handles.push(stateChangeHandle);

      // Native push notifications (FCM) on Android. This only registers when
      // google-services.json is present; otherwise it fails quietly.
      try {
        const { PushNotifications } = await import("@capacitor/push-notifications");
        const permission = await PushNotifications.requestPermissions();
        if (permission.receive === "granted") {
          await PushNotifications.register();
          PushNotifications.addListener("registration", async (token) => {
            try {
              const user = (await import("firebase/auth")).getAuth().currentUser;
              if (!user) return;
              const { getFirestore, collection, addDoc, query, where, getDocs, serverTimestamp } =
                await import("firebase/firestore");
              const db = getFirestore();
              const existing = await getDocs(
                query(collection(db, "fcmTokens"), where("userId", "==", user.uid), where("token", "==", token.value))
              );
              if (existing.empty) {
                await addDoc(collection(db, "fcmTokens"), {
                  userId: user.uid,
                  token: token.value,
                  platform: "android",
                  enabled: true,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            } catch (error) {
              console.warn("Inclura could not save the native push token:", error);
            }
          });
          PushNotifications.addListener("registrationError", (error) => {
            console.warn("Inclura native push registration error:", error);
          });
        }
      } catch (error) {
        console.warn("Inclura native push setup skipped:", error);
      }
    }

    setup();

    return () => {
      cancelled = true;
      handles.forEach((handle) => handle?.remove?.());
    };
  }, [navigate]);

  return null;
}
