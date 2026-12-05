import { auth } from "../firebase";
import DashboardLayout from "../components/DashboardLayout";
import ProfileGallery from "../components/ProfileGallery";

export default function Gallery() {
  const userId = auth.currentUser?.uid;
  return (
    <DashboardLayout>
      <main style={{ maxWidth: 1100, margin: "0 auto", color: "#f8fafc" }}>
        <header style={{ marginBottom: 20 }}>
          <h1 style={{ margin: 0 }}>Gallery</h1>
          <p style={{ color: "#cbd5e1", marginTop: 8 }}>
            Your saved photos and videos together in one place.
          </p>
        </header>
        <ProfileGallery userId={userId} isOwner showUploader={false} />
      </main>
    </DashboardLayout>
  );
}
