
import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Logo } from "./Logo";

// ============================================================
// MAIN NAVIGATION
// ============================================================

const NAV = [
    { to: "/", label: "Overview Dashboard", icon: "🏠" },
    { to: "/content", label: "Content Studio", icon: "✍️" },

    // Post approval queue
    { to: "/approvals", label: "Post Needs Review", icon: "📋" },

    { to: "/calendar", label: "Social Media Calendar", icon: "🗓️" },
    { to: "/inbox", label: "Comments & Inbox", icon: "💬" },
    { to: "/agents", label: "AI Agents", icon: "🤖" },
    { to: "/analytics", label: "Analytics & Reports", icon: "📊" },
    { to: "/integrations", label: "Integrations", icon: "🔌" },
    { to: "/settings", label: "Settings", icon: "⚙️" },
];

// ============================================================
// LAYOUT COMPONENT
// ============================================================

export function Layout() {
    const { user, logout } = useAuth();

    const [open, setOpen] = useState(false);

    const { pathname } = useLocation();

    // Identify the current navigation page
    const current = NAV.find((item) =>
        item.to === "/"
            ? pathname === "/"
            : pathname === item.to || pathname.startsWith(`${item.to}/`)
    );

    return (
        <div className="app-shell">

            {/* ==================================================
                SIDEBAR
            ================================================== */}

            <aside className={`sidebar ${open ? "open" : ""}`}>

                {/* BRAND */}
                <div className="brand">
                    <Logo />

                    <div>
                        <strong>HH AI Manager</strong>
                        <span>HH Healing Hearts Inc.</span>
                    </div>
                </div>

                {/* NAVIGATION */}
                <nav className="nav" aria-label="Main navigation">

                    {NAV.map((item) => (
                        <NavLink
                            key={item.to}
                            to={item.to}
                            end={item.to === "/"}
                            onClick={() => setOpen(false)}
                            className={({ isActive }) =>
                                isActive ? "active" : ""
                            }
                        >
                            <span className="icon" aria-hidden="true">
                                {item.icon}
                            </span>

                            <span>{item.label}</span>
                        </NavLink>
                    ))}

                </nav>

                {/* SIDEBAR SPACER */}
                <div className="spacer" />

                {/* ORGANIZATION TAGLINE */}
                <div
                    style={{
                        borderTop: "1px solid rgba(255,255,255,.12)",
                        paddingTop: ".75rem",
                        fontSize: ".78rem",
                        opacity: 0.8,
                    }}
                >
                    <em>
                        Touching Hearts. Transforming Lives. Restoring Hope.
                    </em>
                </div>

            </aside>

            {/* ==================================================
                MAIN CONTENT
            ================================================== */}

            <div className="main">

                {/* TOP BAR */}
                <header className="topbar">

                    <div className="row">

                        {/* MOBILE MENU BUTTON */}
                        <button
                            className="hamburger"
                            aria-label="Open menu"
                            aria-expanded={open}
                            onClick={() => setOpen((previous) => !previous)}
                        >
                            ☰
                        </button>

                        <h2>
                            {current?.label ?? "Overview"}
                        </h2>

                    </div>

                    {/* USER INFORMATION */}
                    <div className="user">

                        <div className="avatar" aria-hidden="true">
                            {(user?.display_name || user?.email || "U")
                                .slice(0, 1)
                                .toUpperCase()}
                        </div>

                        <div>
                            <div style={{ fontWeight: 600 }}>
                                {user?.display_name || user?.email}
                            </div>

                            <div
                                className="muted small"
                                style={{ textTransform: "capitalize" }}
                            >
                                {user?.role}
                            </div>
                        </div>

                        {/* SIGN OUT */}
                        <button
                            className="btn-ghost btn-sm"
                            onClick={() => void logout()}
                        >
                            Sign out
                        </button>

                    </div>

                </header>

                {/* PAGE CONTENT */}
                <main className="page">
                    <Outlet />
                </main>

            </div>

        </div>
    );
}
