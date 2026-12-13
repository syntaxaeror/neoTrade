import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login } from "../services/api";
import { useAuthStore } from "../store/authStore";

export default function Login() {
  const [totp, setTotp] = useState("");
  const [error, setError] = useState("");
  const setAuthenticated = useAuthStore((s) => s.setAuthenticated);
  const navigate = useNavigate();

  const submit = async () => {
    try {
      await login(totp);
      setAuthenticated(true);
      navigate("/dashboard");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Login failed");
    }
  };

  return (
    <div className="h-screen flex items-center justify-center bg-zinc-950">
      <div className="w-80">
        <h1 className="text-zinc-100 text-xl mb-4">Neo Terminal</h1>
        <input
          value={totp}
          onChange={(e) => setTotp(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Enter TOTP"
          className="w-full bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-zinc-100 mb-2"
        />
        {error && <p className="text-red-500 text-sm mb-2">{error}</p>}
        <button onClick={submit} className="w-full bg-blue-600 rounded py-2 text-white">Login</button>
      </div>
    </div>
  );
}