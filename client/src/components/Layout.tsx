import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Logo } from "./Logo";

const NAV = [
    { to: "/", label: "Overview Dashboard", icon: "🏠" },
    { to: "/content", label: "Content Studio", icon: "✍️" },
    { to: "/calendar", label: "Social Media Calendar", icon: "🗓️" },
    { to: "/inbox", label: "Comments & Inbox", icon: "💬" },
    { to: "/agents", label: "AI Agents", icon: "🤖" },
    { to: "/analytics", label: "Analytics & Reports", icon: "📊" },
    { to: "/integrations", label: "Integrations", icon: "🔌" },
    { to: "/settings", label: "Settings", icon: "⚙️" },
    {
        to: "/approvals",
        label: "Post Needs Review",
        icon: "📋",
    },
];

export function Layout() {
    const { user, logout } = useAuth();
    const [open, setOpen] = useState(false);
    const { pathname } = useLocation();
    const current = NAV.find((n) => (n.to === "/" ? pathname === "/" : pathname.startsWith(n.to)));

    return (
        <div className="app-shell">
            <aside className={`sidebar ${open ? "open" : ""}`}>
                <div className="brand">
                    <Logo />
                    <div>
                        <strong>HH AI Manager</strong>
                        <span>HH Healing Hearts Inc.</span>
                    </div>
                </div>
                <nav className="nav" aria-label="Main navigation">
                    {NAV.map((n) => (
                        <NavLink
                            key={n.to}
                            to={n.to}
                            end={n.to === "/"}
                            onClick={() => setOpen(false)}
                            className={({ isActive }) => (isActive ? "active" : "")}
                        >
                            <span className="icon" aria-hidden="true">{n.icon}</span>
                            {n.label}
                        </NavLink>
                    ))}
                </nav>
                <div className="spacer" />
                <div style={{ borderTop: "1px solid rgba(255,255,255,.12)", paddingTop: ".75rem", fontSize: ".78rem", opacity: .8 }}>
                    <em>Touching Hearts. Transforming Lives. Restoring Hope.</em>
                </div>
            </aside>

            <div className="main">
                <header className="topbar">
                    <div className="row">
                        <button className="hamburger" aria-label="Open menu" onClick={() => setOpen((o) => !o)}>☰</button>
                        <h2>{current?.label ?? "Overview"}</h2>
                    </div>
                    <div className="user">
                        <div className="avatar" aria-hidden="true">
                            {(user?.display_name || user?.email || "U").slice(0, 1).toUpperCase()}
                        </div>
                        <div>
                            <div style={{ fontWeight: 600 }}>{user?.display_name || user?.email}</div>
                            <div className="muted small" style={{ textTransform: "capitalize" }}>{user?.role}</div>
                        </div>
                        <button className="btn-ghost btn-sm" onClick={logout}>Sign out</button>
                    </div>
                </header>
                <main className="page">
                    <Outlet />
                </main>
            </div>
        </div>
    );
}