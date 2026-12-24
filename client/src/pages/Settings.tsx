import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Settings {
    id: number;
    org_name: string;
    timezone: string;
    auto_publish: boolean;
    auto_reply: boolean;
    quiet_hours_start: string;
    quiet_hours_end: string;
    escalation_email: string;
    emergency_stop: boolean;
    credentials: Record<string, string>;

    // photo publishing
    photo_publishing_mode: "approval" | "automatic";
    photo_auto_publish_enabled: boolean;
    photo_auto_publish_platforms: string[];
    photo_max_per_day: number;
}

interface ManagedUser {
    id: string;
    email: string;
    display_name: string;
    role: "admin" | "editor" | "viewer";
    created_at: string;
}

const PHOTO_PLATFORMS: Array<{ key: "facebook" | "instagram"; label: string }> = [
    { key: "facebook", label: "Facebook" },
    { key: "instagram", label: "Instagram" },
];

export function SettingsPage() {
    const [s, setS] = useState<Settings | null>(null);
    const [activity, setActivity] = useState<any[]>([]);
    const [users, setUsers] = useState<ManagedUser[]>([]);

    const [busy, setBusy] = useState(false);
    const [creatingUser, setCreatingUser] = useState(false);
    const [loadingUsers, setLoadingUsers] = useState(false);

    const [displayName, setDisplayName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [role, setRole] = useState<"admin" | "editor">("editor");

    const { user } = useAuth();
    const toast = useToast();
    const isAdmin = user?.role === "admin";

    async function loadUsers() {
        if (!isAdmin) return;

        setLoadingUsers(true);

        try {
            const result = await api.get<ManagedUser[]>("/users");
            setUsers(result);
        } catch (e: any) {
            toast.push(e?.error || "Unable to load users.", "error");
        } finally {
            setLoadingUsers(false);
        }
    }

    async function load() {
        try {
            const [st, act] = await Promise.all([
                api.get<Settings>("/settings"),
                api.get<any[]>("/activity?limit=25"),
            ]);

            setS(st);
            setActivity(act);

            if (isAdmin) {
                await loadUsers();
            }
        } catch (e: any) {
            toast.push(e?.error || "Unable to load settings.", "error");
        }
    }

    useEffect(() => {
        load();
    }, [isAdmin]);

    function patch<K extends keyof Settings>(k: K, v: Settings[K]) {
        setS((current) =>
            current ? { ...current, [k]: v } : current
        );
    }

    function togglePhotoPlatform(platform: "facebook" | "instagram", checked: boolean) {
        setS((current) => {
            if (!current) return current;
            const existing = Array.isArray(current.photo_auto_publish_platforms)
                ? current.photo_auto_publish_platforms
                : [];
            const next = checked
                ? Array.from(new Set([...existing, platform]))
                : existing.filter((p) => p !== platform);
            return { ...current, photo_auto_publish_platforms: next };
        });
    }

    async function save(e: FormEvent) {
        e.preventDefault();

        if (!s || !isAdmin) return;

        // Client-side guard: the backend rejects an empty platform list.
        if (
            s.photo_publishing_mode === "automatic" &&
            s.photo_auto_publish_enabled &&
            (s.photo_auto_publish_platforms?.length ?? 0) === 0
        ) {
            toast.push("Select at least one platform for automatic photo publishing.", "error");
            return;
        }

        setBusy(true);

        try {
            await api.patch("/settings", {
                org_name: s.org_name,
                timezone: s.timezone,
                auto_publish: s.auto_publish,
                auto_reply: s.auto_reply,
                quiet_hours_start: s.quiet_hours_start,
                quiet_hours_end: s.quiet_hours_end,
                escalation_email: s.escalation_email,
                photo_publishing_mode: s.photo_publishing_mode,
                photo_auto_publish_enabled: s.photo_auto_publish_enabled,
                photo_auto_publish_platforms: s.photo_auto_publish_platforms,
                photo_max_per_day: s.photo_max_per_day,
            });

            toast.push("Settings saved successfully.");
            await load();
        } catch (e: any) {
            toast.push(e?.error || "Unable to save settings.", "error");
        } finally {
            setBusy(false);
        }
    }

    async function toggleStop() {
        if (!s || !isAdmin) return;

        try {
            await api.patch("/settings", {
                emergency_stop: !s.emergency_stop,
            });

            toast.push(
                s.emergency_stop
                    ? "Emergency stop released"
                    : "Emergency stop engaged",
                s.emergency_stop ? "success" : "error"
            );

            await load();
        } catch (e: any) {
            toast.push(e?.error || "Unable to update emergency stop.", "error");
        }
    }

    async function createUser(e: FormEvent) {
        e.preventDefault();

        if (!isAdmin) return;

        if (password.length < 8) {
            toast.push("Password must contain at least 8 characters.", "error");
            return;
        }

        setCreatingUser(true);

        try {
            const result = await api.post<{
                message: string;
                user: ManagedUser;
            }>("/users", {
                email: email.trim().toLowerCase(),
                password,
                displayName: displayName.trim(),
                role,
            });

            toast.push(result.message || "User account created successfully.");

            setDisplayName("");
            setEmail("");
            setPassword("");
            setRole("editor");

            await loadUsers();
        } catch (e: any) {
            toast.push(
                e?.error || "Unable to create user account.",
                "error"
            );
        } finally {
            setCreatingUser(false);
        }
    }

    if (!s) return <Spinner />;

    return (
        <div className="grid cols-2">
            <div>
                {/* EMERGENCY STOP */}

                <div
                    className="card"
                    style={
                        s.emergency_stop
                            ? { borderColor: "var(--red)" }
                            : undefined
                    }
                >
                    <div className="card-header">
                        <h3>Emergency stop</h3>

                        <span
                            className={`pill ${s.emergency_stop ? "red" : "green"
                                }`}
                        >
                            {s.emergency_stop ? "ENGAGED" : "normal"}
                        </span>
                    </div>

                    <p className="small">
                        When engaged, the publishing and engagement agents
                        are halted and routine auto-replies stop.
                        Escalations continue to be routed to a human.
                    </p>

                    <button
                        className={
                            s.emergency_stop ? "btn-primary" : "btn-danger"
                        }
                        onClick={toggleStop}
                        disabled={!isAdmin}
                    >
                        {s.emergency_stop
                            ? "Release emergency stop"
                            : "Engage emergency stop"}
                    </button>

                    {!isAdmin && (
                        <div className="muted small mt-1">
                            Admin only.
                        </div>
                    )}
                </div>

                {/* ORGANIZATION SETTINGS */}

                <form className="card mt-2" onSubmit={save}>
                    <div className="card-header">
                        <h3>Organization</h3>
                    </div>

                    <div className="form-row">
                        <label>Organization name</label>
                        <input
                            value={s.org_name}
                            onChange={(e) =>
                                patch("org_name", e.target.value)
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <div className="form-row">
                        <label>Timezone</label>
                        <input
                            value={s.timezone}
                            onChange={(e) =>
                                patch("timezone", e.target.value)
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <div className="form-row">
                        <label>Escalation email</label>
                        <input
                            type="email"
                            value={s.escalation_email}
                            onChange={(e) =>
                                patch("escalation_email", e.target.value)
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <div className="form-row">
                        <label>Quiet hours start</label>
                        <input
                            value={s.quiet_hours_start}
                            onChange={(e) =>
                                patch("quiet_hours_start", e.target.value)
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <div className="form-row">
                        <label>Quiet hours end</label>
                        <input
                            value={s.quiet_hours_end}
                            onChange={(e) =>
                                patch("quiet_hours_end", e.target.value)
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <div className="row">
                        <label className="row" style={{ gap: ".35rem" }}>
                            <input
                                type="checkbox"
                                style={{ width: "auto" }}
                                checked={s.auto_publish}
                                onChange={(e) =>
                                    patch("auto_publish", e.target.checked)
                                }
                                disabled={!isAdmin}
                            />
                            Auto-publish
                        </label>

                        <label className="row" style={{ gap: ".35rem" }}>
                            <input
                                type="checkbox"
                                style={{ width: "auto" }}
                                checked={s.auto_reply}
                                onChange={(e) =>
                                    patch("auto_reply", e.target.checked)
                                }
                                disabled={!isAdmin}
                            />
                            Auto-reply routine comments
                        </label>
                    </div>

                    {/* PHOTO PUBLISHING */}

                    <div className="divider mt-2 mb-2" />

                    <div className="card-header">
                        <h3>Photo publishing</h3>
                    </div>

                    <p className="small muted">
                        Controls how raw photos from the Core Values Photo
                        Library are scheduled once a post is created for them.
                    </p>

                    <div className="form-row">
                        <label>Publishing mode</label>
                        <select
                            value={s.photo_publishing_mode ?? "approval"}
                            onChange={(e) =>
                                patch(
                                    "photo_publishing_mode",
                                    e.target.value as "approval" | "automatic"
                                )
                            }
                            disabled={!isAdmin}
                        >
                            <option value="approval">
                                Approval required
                            </option>
                            <option value="automatic">
                                Automatic scheduling
                            </option>
                        </select>
                    </div>

                    <div className="form-row">
                        <label className="row" style={{ gap: ".35rem" }}>
                            <input
                                type="checkbox"
                                style={{ width: "auto" }}
                                checked={Boolean(s.photo_auto_publish_enabled)}
                                onChange={(e) =>
                                    patch(
                                        "photo_auto_publish_enabled",
                                        e.target.checked
                                    )
                                }
                                disabled={!isAdmin}
                            />
                            Allow automatic photo publishing
                        </label>
                    </div>

                    <div className="form-row">
                        <label>Platforms for automatic publishing</label>
                        <div className="row" style={{ gap: "1rem" }}>
                            {PHOTO_PLATFORMS.map((p) => {
                                const checked = (s.photo_auto_publish_platforms ?? []).includes(p.key);
                                return (
                                    <label
                                        key={p.key}
                                        className="row"
                                        style={{ gap: ".35rem" }}
                                    >
                                        <input
                                            type="checkbox"
                                            style={{ width: "auto" }}
                                            checked={checked}
                                            onChange={(e) =>
                                                togglePhotoPlatform(p.key, e.target.checked)
                                            }
                                            disabled={!isAdmin}
                                        />
                                        {p.label}
                                    </label>
                                );
                            })}
                        </div>
                    </div>

                    <div className="form-row">
                        <label>Max raw photos published per day</label>
                        <input
                            type="number"
                            min={1}
                            max={20}
                            value={s.photo_max_per_day ?? 2}
                            onChange={(e) =>
                                patch(
                                    "photo_max_per_day",
                                    Math.max(1, Math.min(20, Number(e.target.value) || 1))
                                )
                            }
                            disabled={!isAdmin}
                        />
                    </div>

                    <button
                        className="btn-primary mt-2"
                        disabled={!isAdmin || busy}
                    >
                        {busy ? "Saving…" : "Save settings"}
                    </button>
                </form>

                {/* USER MANAGEMENT */}

                {isAdmin && (
                    <div className="card mt-2">
                        <div className="card-header">
                            <h3>User Management</h3>
                            <span className="pill green">Admin</span>
                        </div>

                        <p className="small muted">
                            Create accounts for people who need access
                            to HH Healing Hearts AI Manager.
                        </p>

                        <form onSubmit={createUser}>
                            <div className="form-row">
                                <label>Full name</label>
                                <input
                                    type="text"
                                    placeholder="Enter user's full name"
                                    value={displayName}
                                    onChange={(e) =>
                                        setDisplayName(e.target.value)
                                    }
                                    required
                                    maxLength={80}
                                />
                            </div>

                            <div className="form-row">
                                <label>Email address</label>
                                <input
                                    type="email"
                                    placeholder="Enter email address"
                                    value={email}
                                    onChange={(e) =>
                                        setEmail(e.target.value)
                                    }
                                    required
                                    maxLength={254}
                                />
                            </div>

                            <div className="form-row">
                                <label>Temporary password</label>
                                <input
                                    type="password"
                                    placeholder="Minimum 8 characters"
                                    value={password}
                                    onChange={(e) =>
                                        setPassword(e.target.value)
                                    }
                                    required
                                    minLength={8}
                                    maxLength={128}
                                    autoComplete="new-password"
                                />
                            </div>

                            <div className="form-row">
                                <label>Account role</label>
                                <select
                                    value={role}
                                    onChange={(e) =>
                                        setRole(
                                            e.target.value as
                                            | "admin"
                                            | "editor"
                                        )
                                    }
                                >
                                    <option value="editor">
                                        Editor
                                    </option>
                                    <option value="admin">
                                        Admin
                                    </option>
                                </select>
                            </div>

                            <button
                                type="submit"
                                className="btn-primary mt-2"
                                disabled={creatingUser}
                            >
                                {creatingUser
                                    ? "Creating account…"
                                    : "Create user account"}
                            </button>
                        </form>

                        <div className="divider mt-2 mb-2" />

                        <div className="card-header">
                            <h3>Registered users</h3>

                            <button
                                type="button"
                                className="btn-secondary"
                                onClick={loadUsers}
                                disabled={loadingUsers}
                            >
                                {loadingUsers ? "Loading…" : "Refresh"}
                            </button>
                        </div>

                        {loadingUsers ? (
                            <Spinner />
                        ) : users.length === 0 ? (
                            <p className="muted small">
                                No users found.
                            </p>
                        ) : (
                            <div style={{ overflowX: "auto" }}>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Name</th>
                                            <th>Email</th>
                                            <th>Role</th>
                                            <th>Created</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {users.map((u) => (
                                            <tr key={u.id}>
                                                <td>
                                                    {u.display_name || "—"}
                                                </td>

                                                <td>{u.email}</td>

                                                <td>
                                                    <span
                                                        className={`pill ${u.role === "admin"
                                                            ? "green"
                                                            : "blue"
                                                            }`}
                                                    >
                                                        {u.role}
                                                    </span>
                                                </td>

                                                <td className="small muted">
                                                    {u.created_at
                                                        ? new Date(
                                                            u.created_at
                                                        ).toLocaleDateString()
                                                        : "—"}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ACTIVITY LOG */}

            <div className="card">
                <div className="card-header">
                    <h3>Activity log</h3>
                    <span className="muted small">Latest 25</span>
                </div>

                <div style={{ overflowX: "auto" }}>
                    <table>
                        <thead>
                            <tr>
                                <th>When</th>
                                <th>Actor</th>
                                <th>Action</th>
                                <th>Target</th>
                            </tr>
                        </thead>

                        <tbody>
                            {activity.map((a) => (
                                <tr key={a.id}>
                                    <td className="small muted">
                                        {new Date(a.at).toLocaleString()}
                                    </td>

                                    <td>
                                        {a.actor}
                                        <div className="small muted">
                                            {a.role}
                                        </div>
                                    </td>

                                    <td>{a.action}</td>

                                    <td>
                                        <span className="tag">
                                            {a.target}
                                        </span>
                                    </td>
                                </tr>
                            ))}

                            {activity.length === 0 && (
                                <tr>
                                    <td colSpan={4} className="muted small">
                                        No activity recorded yet.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}