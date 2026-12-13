import { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import UniversalSearch from "./UniversalSearch";
import { useAuthStore } from "../store/authStore";
import { logout as apiLogout } from "../services/api";

const NAV_ITEMS = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/option-chain", label: "Option Chain" },
  { to: "/orders", label: "Orders" },
  { to: "/positions", label: "Positions" },
];

export default function Layout({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const setAuthenticated = useAuthStore((s) => s.setAuthenticated);

  const handleLogout = async () => {
    try {
      await apiLogout();
    } finally {
      setAuthenticated(false);
      navigate("/");
    }
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <header className="border-b border-border bg-panel">
        <div className="flex items-center gap-6 px-4 h-14">
          <span className="text-zinc-100 font-semibold tracking-tight whitespace-nowrap">
            Neo Terminal
          </span>

          <nav className="flex gap-1">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `px-3 py-1.5 rounded text-sm transition-colors ${
                    isActive
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex-1 max-w-md">
            <UniversalSearch />
          </div>

          <button
            onClick={handleLogout}
            className="ml-auto text-zinc-500 hover:text-zinc-100 text-sm"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="flex-1">{children}</main>
    </div>
  );
}