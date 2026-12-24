import { Navigate, Route, Routes } from "react-router-dom";

import { Layout } from "./components/Layout";
import { Protected } from "./components/Protected";

import { useAuth } from "./lib/auth";

import { Login } from "./pages/Login";
import { Register } from "./pages/Register";
import { Dashboard } from "./pages/Dashboard";
import { ContentStudio } from "./pages/ContentStudio";
import { Calendar } from "./pages/Calendar";
import { Inbox } from "./pages/Inbox";
import { Agents } from "./pages/Agents";
import { Analytics } from "./pages/Analytics";
import { Integrations } from "./pages/Integrations";
import { SettingsPage } from "./pages/Settings";
import NeedsReview from "./pages/NeedsReview";
import { RawPhotoPublisher } from "./pages/RawPhotoPublisher";
import { CoreValuesPhotos } from "./pages/CoreValuesPhotos";

// Redirect each authenticated user to their permitted homepage.
function RoleHome() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="container">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  switch (user.role) {
    case "admin":
      return <Dashboard />;

    case "editor":
      return <Navigate to="/content" replace />;

    case "viewer":
    default:
      return <Navigate to="/analytics" replace />;
  }
}

export default function App() {
  return (
    <Routes>
      {/* Public pages */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />

      {/* Authenticated application */}
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        {/* Role-based homepage */}
        <Route index element={<RoleHome />} />

        {/* Admin and Editor */}
        <Route
          path="content"
          element={
            <Protected roles={["admin", "editor"]}>
              <ContentStudio />
            </Protected>
          }
        />

        {/*
         * Upload Images — sidebar links here.
         * Reuses the existing CoreValuesPhotos page (the one with the
         * upload button). Without this route the catchall below would
         * bounce you back to "/", which looked like "nothing happens".
         */}
        <Route
          path="upload"
          element={
            <Protected roles={["admin", "editor"]}>
              <CoreValuesPhotos />
            </Protected>
          }
        />

        <Route
          path="photos"
          element={
            <Protected roles={["admin", "editor"]}>
              <RawPhotoPublisher />
            </Protected>
          }
        />

        <Route
          path="core-values-photos"
          element={
            <Protected roles={["admin", "editor"]}>
              <CoreValuesPhotos />
            </Protected>
          }
        />

        <Route
          path="calendar"
          element={
            <Protected roles={["admin", "editor"]}>
              <Calendar />
            </Protected>
          }
        />

        <Route
          path="inbox"
          element={
            <Protected roles={["admin", "editor"]}>
              <Inbox />
            </Protected>
          }
        />

        {/* Admin, Editor and Viewer */}
        <Route
          path="analytics"
          element={
            <Protected roles={["admin", "editor", "viewer"]}>
              <Analytics />
            </Protected>
          }
        />

        {/* Admin only */}
        <Route
          path="approvals"
          element={
            <Protected roles={["admin"]}>
              <NeedsReview />
            </Protected>
          }
        />

        <Route
          path="agents"
          element={
            <Protected roles={["admin"]}>
              <Agents />
            </Protected>
          }
        />

        <Route
          path="integrations"
          element={
            <Protected roles={["admin"]}>
              <Integrations />
            </Protected>
          }
        />

        <Route
          path="settings"
          element={
            <Protected roles={["admin"]}>
              <SettingsPage />
            </Protected>
          }
        />
      </Route>

      {/* Unknown routes */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}