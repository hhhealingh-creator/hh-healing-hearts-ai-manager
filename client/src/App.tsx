import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { Protected } from "./components/Protected";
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

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />

      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="content" element={<ContentStudio />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="agents" element={<Agents />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="integrations" element={<Integrations />} />
        <Route path="approvals" element={<NeedsReview />} />
        <Route path="settings" element={<Protected roles={["admin"]}><SettingsPage /></Protected>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}