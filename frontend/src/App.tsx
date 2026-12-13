import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Instrument from "./pages/Instrument";
import OptionChain from "./pages/OptionChain";
import Orders from "./pages/Orders";
import Positions from "./pages/Positions";
import Layout from "./components/Layout";
import { useLiveSocket } from "./hooks/useLiveSocket";
import { useAuthStore } from "./store/authStore";
import { getSession } from "./services/api";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const authenticated = useAuthStore((s) => s.authenticated);
  if (!authenticated) return <Navigate to="/" replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  useLiveSocket();
  useGlobalShortcuts();
  const setAuthenticated = useAuthStore((s) => s.setAuthenticated);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    getSession()
      .then(({ data }) => setAuthenticated(!!data.authenticated))
      .catch(() => setAuthenticated(false))
      .finally(() => setCheckingSession(false));
  }, [setAuthenticated]);

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center text-zinc-500">
        Checking session...
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Login />} />
        <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
        <Route path="/instrument/:segment/:token" element={<ProtectedRoute><Instrument /></ProtectedRoute>} />
        <Route path="/option-chain" element={<ProtectedRoute><OptionChain /></ProtectedRoute>} />
        <Route path="/orders" element={<ProtectedRoute><Orders /></ProtectedRoute>} />
        <Route path="/positions" element={<ProtectedRoute><Positions /></ProtectedRoute>} />
      </Routes>
    </BrowserRouter>
  );
}