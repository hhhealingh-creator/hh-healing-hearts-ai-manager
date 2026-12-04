
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Status {
    meta: {
        connected: boolean;
        facebook: { connected: boolean; pageId?: string };
        instagram: { connected: boolean; businessId?: string };
    };
    ai: { configured: boolean; model: string | null };
}

interface Account {
    id: string;
    platform: string;
    name: string;
    handle: string;
    status: string;
    followers: number;
    publishing_enabled: boolean;
    last_synced_at: string | null;
}

const STATUS_COLORS: Record<string, { color: string; soft: string }> = {
    connected: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    configured: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    enabled: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    active: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    synced: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    scheduled: { color: "#2563eb", soft: "rgba(37,99,235,.12)" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    paused: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    draft: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    disabled: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    disconnected: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    failed: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
    error: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
};

const DEFAULT_STATUS = {
    color: "#6b7280",
    soft: "rgba(107,114,128,.14)",
};

const statusColor = (s: string) =>
    STATUS_COLORS[(s || "").toLowerCase()] ?? DEFAULT_STATUS;

function IconBadge({
    icon,
    color,
    soft,
    size = 40,
}: {
    icon: string;
    color: string;
    soft: string;
    size?: number;
}) {
    return (
        <span
            aria-hidden="true"
            style={{
                width: size,
                height: size,
                borderRadius: Math.round(size * 0.3),
                background: soft,
                color,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: size * 0.46,
                flex: "0 0 auto",
            }}
        >
            <i className={`bi ${icon}`} />
        </span>
    );
}

function StatusPill({ status }: { status: string }) {
    const c = statusColor(status);

    return (
        <span
            className="pill"
            style={{
                color: c.color,
                background: c.soft,
                border: `1px solid ${c.color}33`,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: ".3rem",
            }}
        >
            <i
                className="bi bi-circle-fill"
                style={{ fontSize: ".45rem" }}
                aria-hidden="true"
            />
            {status}
        </span>
    );
}

function CardTitle({
    icon,
    color,
    soft,
    children,
}: {
    icon: string;
    color: string;
    soft: string;
    children: React.ReactNode;
}) {
    return (
        <h3
            style={{
                display: "flex",
                alignItems: "center",
                gap: ".55rem",
                margin: 0,
            }}
        >
            <IconBadge icon={icon} color={color} soft={soft} size={28} />
            {children}
        </h3>
    );
}

function Switch({
    checked,
    onChange,
    disabled,
    label,
}: {
    checked: boolean;
    onChange: () => void;
    disabled?: boolean;
    label: string;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={onChange}
            style={{
                width: 38,
                height: 22,
                borderRadius: 11,
                background: checked ? "#059669" : "var(--line)",
                border: "none",
                position: "relative",
                cursor: disabled ? "not-allowed" : "pointer",
                transition: "background .2s",
                padding: 0,
                flex: "0 0 auto",
                opacity: disabled ? 0.6 : 1,
            }}
        >
            <span
                style={{
                    position: "absolute",
                    top: 2,
                    left: checked ? 18 : 2,
                    width: 18,
                    height: 18,
                    borderRadius: "50%",
                    background: "#fff",
                    transition: "left .2s",
                    boxShadow: "0 1px 3px rgba(0,0,0,.2)",
                }}
            />
        </button>
    );
}

const PLATFORM_META: Record<
    string,
    { icon: string; color: string; soft: string; label: string }
> = {
    facebook: {
        icon: "bi-facebook",
        color: "#1877f2",
        soft: "rgba(24,119,242,.12)",
        label: "Facebook",
    },
    instagram: {
        icon: "bi-instagram",
        color: "#e1306c",
        soft: "rgba(225,48,108,.12)",
        label: "Instagram",
    },
};

const platformMeta = (p: string) =>
    PLATFORM_META[(p || "").toLowerCase()] ?? {
        icon: "bi-share-fill",
        color: "#6b7280",
        soft: "rgba(107,114,128,.14)",
        label: p,
    };

export function Integrations() {
    const [status, setStatus] = useState<Status | null>(null);
    const [accounts, setAccounts] = useState<Account[] | null>(null);

    const [insights, setInsights] = useState<any>(null);
    const [busy, setBusy] = useState(false);
    const [loadingPage, setLoadingPage] = useState(true);
    const [insightsError, setInsightsError] = useState<string | null>(null);

    const toast = useToast();

    async function load() {
        try {
            const [s, a] = await Promise.all([
                api.get<Status>("/integrations/status"),
                api.get<Account[]>("/accounts"),
            ]);

            setStatus(s);
            setAccounts(a);
        } catch (e: any) {
            console.error("Integrations loading error:", e);

            toast.push(
                e?.error || e?.message || "Failed to load integrations",
                "error"
            );
        } finally {
            setLoadingPage(false);
        }
    }

    useEffect(() => {
        void load();
    }, []);

    async function togglePublish(a: Account) {
        try {
            await api.patch(`/accounts/${a.id}`, {
                publishing_enabled: !a.publishing_enabled,
            });

            toast.push(
                `${a.handle} publishing ${!a.publishing_enabled ? "enabled" : "disabled"
                }`
            );

            await load();
        } catch (e: any) {
            console.error("Publishing update error:", e);

            toast.push(
                e?.error || e?.message || "Failed to update publishing",
                "error"
            );
        }
    }

    async function fetchInsights() {
        if (busy) return;

        console.log("Pull Live Insights clicked");

        setBusy(true);
        setInsightsError(null);

        try {
            console.log("Requesting: /integrations/meta/insights");

            const result = await api.get<any>(
                "/integrations/meta/insights"
            );

            console.log("Meta insights response:", result);

            setInsights(result);

            toast.push("Live insights loaded successfully", "success");
        } catch (e: any) {
            console.error("Meta insights request failed:", e);

            const message =
                e?.error ||
                e?.message ||
                "Unable to retrieve Meta insights. Check the backend logs.";

            setInsightsError(message);

            toast.push(message, "error");
        } finally {
            setBusy(false);
        }
    }

    if (loadingPage) {
        return <Spinner />;
    }

    if (!status || !accounts) {
        return (
            <div className="card">
                <p className="muted">
                    Unable to load integrations. Refresh the page and check
                    the backend logs if the problem continues.
                </p>
                <button
                    type="button"
                    className="btn-sm"
                    onClick={() => {
                        setLoadingPage(true);
                        void load();
                    }}
                >
                    Retry
                </button>
            </div>
        );
    }

    const metaRows = [
        {
            key: "facebook" as const,
            label: "Facebook Page",
            connected: status.meta.facebook.connected,
            id: status.meta.facebook.pageId,
        },
        {
            key: "instagram" as const,
            label: "Instagram Business",
            connected: status.meta.instagram.connected,
            id: status.meta.instagram.businessId,
        },
    ];

    return (
        <>
            <div className="grid cols-2">
                {/* META INTEGRATION */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle
                            icon="bi-meta"
                            color="#1d4ed8"
                            soft="rgba(29,78,216,.12)"
                        >
                            Meta
                        </CardTitle>

                        <StatusPill
                            status={
                                status.meta.connected
                                    ? "connected"
                                    : "disconnected"
                            }
                        />
                    </div>

                    {metaRows.map((p) => {
                        const m = PLATFORM_META[p.key];

                        return (
                            <div
                                key={p.key}
                                className="row"
                                style={{
                                    padding: ".7rem 0",
                                    borderBottom: "1px solid var(--line)",
                                }}
                            >
                                <IconBadge
                                    icon={m.icon}
                                    color={m.color}
                                    soft={m.soft}
                                    size={32}
                                />

                                <div>
                                    <div style={{ fontWeight: 600 }}>
                                        {p.label}
                                    </div>

                                    <div className="muted small">
                                        {p.connected
                                            ? p.id
                                                ? `ID: ${p.id}`
                                                : "Connected"
                                            : "Not connected"}
                                    </div>
                                </div>

                                <div className="spacer" />

                                <StatusPill
                                    status={
                                        p.connected
                                            ? "connected"
                                            : "disconnected"
                                    }
                                />
                            </div>
                        );
                    })}

                    <div
                        className="small muted"
                        style={{
                            marginTop: ".85rem",
                            padding: ".6rem .75rem",
                            background: "rgba(107,114,128,.06)",
                            borderRadius: 8,
                        }}
                    >
                        Configure credentials in <code>.env</code>
                    </div>

                    {/* LIVE INSIGHTS BUTTON */}
                    <div style={{ marginTop: ".85rem" }}>
                        <button
                            type="button"
                            className="btn-sm"
                            onClick={fetchInsights}
                            disabled={busy}
                            aria-busy={busy}
                        >
                            <i
                                className={`bi ${busy
                                        ? "bi-arrow-repeat"
                                        : "bi-cloud-download"
                                    }`}
                                style={{ marginRight: ".35rem" }}
                                aria-hidden="true"
                            />

                            {busy
                                ? "Loading insights..."
                                : "Pull Live Insights"}
                        </button>

                        {!status.meta.connected && (
                            <p
                                className="small"
                                style={{
                                    color: "#d97706",
                                    marginTop: ".6rem",
                                }}
                            >
                                Meta is currently reported as disconnected.
                                The request will still be attempted so we can
                                identify the problem.
                            </p>
                        )}

                        {insightsError && (
                            <div
                                role="alert"
                                style={{
                                    marginTop: "1rem",
                                    padding: ".75rem",
                                    borderRadius: 8,
                                    background: "rgba(220,38,38,.08)",
                                    color: "#dc2626",
                                    border: "1px solid rgba(220,38,38,.2)",
                                }}
                            >
                                <strong>Insights error</strong>
                                <div className="small" style={{ marginTop: 4 }}>
                                    {insightsError}
                                </div>
                            </div>
                        )}

                        {insights !== null && (
                            <div style={{ marginTop: "1rem" }}>
                                <div
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        marginBottom: ".5rem",
                                    }}
                                >
                                    <strong>Live Insights Response</strong>
                                    <button
                                        type="button"
                                        className="btn-sm"
                                        onClick={() => setInsights(null)}
                                    >
                                        Clear
                                    </button>
                                </div>

                                <pre
                                    className="small"
                                    style={{
                                        maxHeight: 300,
                                        overflow: "auto",
                                        whiteSpace: "pre-wrap",
                                        overflowWrap: "anywhere",
                                        background: "rgba(107,114,128,.06)",
                                        borderRadius: 8,
                                        padding: ".75rem",
                                    }}
                                >
                                    {JSON.stringify(insights, null, 2)}
                                </pre>
                            </div>
                        )}
                    </div>
                </div>

                {/* AI MODEL PROVIDER */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle
                            icon="bi-stars"
                            color="#7c3aed"
                            soft="rgba(124,58,237,.12)"
                        >
                            AI model provider
                        </CardTitle>

                        <StatusPill
                            status={
                                status.ai.configured
                                    ? "configured"
                                    : "disconnected"
                            }
                        />
                    </div>

                    <div className="row" style={{ padding: ".7rem 0" }}>
                        <IconBadge
                            icon="bi-cpu"
                            color="#7c3aed"
                            soft="rgba(124,58,237,.12)"
                            size={32}
                        />

                        <div>
                            <div style={{ fontWeight: 600 }}>
                                {status.ai.configured
                                    ? status.ai.model ?? "Model configured"
                                    : "No model configured"}
                            </div>

                            <div className="muted small">
                                {status.ai.configured
                                    ? "OpenAI provider is ready to serve AI features."
                                    : "Set OPENAI_API_KEY in .env to enable AI features."}
                            </div>
                        </div>
                    </div>

                    {!status.ai.configured && (
                        <div
                            className="small muted"
                            style={{
                                marginTop: ".5rem",
                                padding: ".6rem .75rem",
                                background: "rgba(107,114,128,.06)",
                                borderRadius: 8,
                            }}
                        >
                            Optional overrides: <code>OPENAI_MODEL</code>,{" "}
                            <code>OPENAI_BASE_URL</code>
                        </div>
                    )}
                </div>
            </div>

            {/* CONNECTED ACCOUNTS */}
            <div className="card mt-2">
                <div className="card-header">
                    <CardTitle
                        icon="bi-people-fill"
                        color="#1d4ed8"
                        soft="rgba(29,78,216,.12)"
                    >
                        Accounts
                    </CardTitle>

                    <span className="small muted">
                        {accounts.length} connected
                    </span>
                </div>

                {accounts.length === 0 && (
                    <div
                        className="muted small"
                        style={{ padding: "1.25rem 0" }}
                    >
                        No accounts connected yet.
                    </div>
                )}

                {accounts.length > 0 && (
                    <div style={{ overflowX: "auto" }}>
                        <table>
                            <thead>
                                <tr>
                                    <th>Account</th>
                                    <th>Platform</th>
                                    <th>Followers</th>
                                    <th>Status</th>
                                    <th>Publishing</th>
                                    <th>Last synced</th>
                                </tr>
                            </thead>

                            <tbody>
                                {accounts.map((a) => {
                                    const m = platformMeta(a.platform);

                                    return (
                                        <tr key={a.id}>
                                            <td>
                                                <div
                                                    className="row"
                                                    style={{ gap: ".6rem" }}
                                                >
                                                    <IconBadge
                                                        icon={m.icon}
                                                        color={m.color}
                                                        soft={m.soft}
                                                        size={32}
                                                    />

                                                    <div>
                                                        <div
                                                            style={{
                                                                fontWeight: 600,
                                                            }}
                                                        >
                                                            {a.name}
                                                        </div>

                                                        <div className="muted small">
                                                            {a.handle}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>

                                            <td>
                                                <span
                                                    className="tag"
                                                    style={{
                                                        color: m.color,
                                                        background: m.soft,
                                                        border: `1px solid ${m.color}33`,
                                                        fontWeight: 600,
                                                    }}
                                                >
                                                    {m.label}
                                                </span>
                                            </td>

                                            <td style={{ fontWeight: 600 }}>
                                                {Number(
                                                    a.followers || 0
                                                ).toLocaleString()}
                                            </td>

                                            <td>
                                                <StatusPill status={a.status} />
                                            </td>

                                            <td>
                                                <Switch
                                                    checked={a.publishing_enabled}
                                                    onChange={() =>
                                                        togglePublish(a)
                                                    }
                                                    label={`${a.publishing_enabled
                                                            ? "Disable"
                                                            : "Enable"
                                                        } publishing for ${a.handle}`}
                                                />
                                            </td>

                                            <td className="muted small">
                                                {a.last_synced_at
                                                    ? new Date(
                                                        a.last_synced_at
                                                    ).toLocaleString()
                                                    : "—"}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </>
    );
}
