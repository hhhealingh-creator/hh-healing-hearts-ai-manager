import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth, Role } from "../lib/auth";
import { Logo } from "./Logo";

interface NavItem {
    to: string;
    label: string;
    icon: string;
    roles: Role[];
}

const ALL_ROLES: Role[] = ["admin", "editor", "viewer"];
const ADMIN_EDITOR: Role[] = ["admin", "editor"];
const ADMIN_ONLY: Role[] = ["admin"];

const NAV: NavItem[] = [
    {
        to: "/",
        label: "Overview Dashboard",
        icon: "🏠",
        roles: ADMIN_ONLY,
    },
    {
        to: "/content",
        label: "Content Studio",
        icon: "✍️",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/upload",
        label: "Upload Images",
        icon: "⬆️",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/approvals",
        label: "Post Needs Review",
        icon: "📋",
        roles: ADMIN_ONLY,
    },
    {
        to: "/photos",
        label: "Raw Photo Publisher",
        icon: "📷",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/core-values-photos",
        label: "Core Values Photo Library",
        icon: "🗂️",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/calendar",
        label: "Social Media Calendar",
        icon: "🗓️",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/inbox",
        label: "Comments & Inbox",
        icon: "💬",
        roles: ADMIN_EDITOR,
    },
    {
        to: "/agents",
        label: "AI Agents",
        icon: "🤖",
        roles: ADMIN_ONLY,
    },
    {
        to: "/analytics",
        label: "Analytics & Reports",
        icon: "📊",
        roles: ALL_ROLES,
    },
    {
        to: "/integrations",
        label: "Integrations",
        icon: "🔌",
        roles: ADMIN_ONLY,
    },
    {
        to: "/settings",
        label: "Settings",
        icon: "⚙️",
        roles: ADMIN_ONLY,
    },
];

export function Layout() {
    const { user, logout } = useAuth();
    const [open, setOpen] = useState(false);
    const { pathname } = useLocation();

    // Normalize the role to lowercase so values like "Admin" / "ADMIN"
    // still match the lowercase Role union.
    const userRole = user?.role
        ? (String(user.role).toLowerCase() as Role)
        : undefined;

    const visibleNavigation = userRole
        ? NAV.filter((item) => item.roles.includes(userRole))
        : [];

    const current = visibleNavigation.find((item) =>
        item.to === "/"
            ? pathname === "/"
            : pathname === item.to || pathname.startsWith(`${item.to}/`)
    );

    // While the user object is still loading, avoid rendering an empty sidebar.
    // (The <Outlet /> is still mounted so the page content is not blocked.)
    const navLoading = !userRole;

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

                <nav
                    className="nav"
                    aria-label="Main navigation"
                    style={{
                        // Make the nav scrollable so long lists are never clipped
                        flex: "1 1 auto",
                        minHeight: 0,
                        overflowY: "auto",
                    }}
                >
                    {navLoading && (
                        <span
                            className="muted small"
                            style={{ opacity: 0.7, padding: ".5rem 0" }}
                        >
                            Loading…
                        </span>
                    )}

                    {visibleNavigation.map((item) => (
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

            <div className="main">
                <header className="topbar">
                    <div className="row">
                        <button
                            className="hamburger"
                            aria-label="Open menu"
                            aria-expanded={open}
                            onClick={() => setOpen((previous) => !previous)}
                        >
                            ☰
                        </button>

                        <h2>{current?.label ?? "Dashboard"}</h2>
                    </div>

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

                        <button
                            className="btn-ghost btn-sm"
                            onClick={() => void logout()}
                        >
                            Sign out
                        </button>
                    </div>
                </header>

                <main className="page">
                    <Outlet />
                </main>
            </div>
        </div>
    );
}