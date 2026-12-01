import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Spinner } from "../components/Spinner";

interface Overview {
    kpis: { followers: number; reach: number; engagement: number; impressions: number; engagementRate: number };
    postsByStatus: Record<string, number>;
    commentsByStatus: Record<string, number>;
    accounts: Array<{ id: string; platform: string; name: string; handle: string; status: string; followers: number }>;
    agents: Array<{ id: string; name: string; enabled: boolean; mode: string; tasks_today: number; success_rate: number }>;
}

interface MetaOverview { kpis: Overview["kpis"]; }

type KpiKey = keyof Overview["kpis"];

/* ---------- icon + colour config ---------- */

const KPI_CARDS: Array<{ key: KpiKey; label: string; icon: string; color: string; soft: string; suffix?: string }> = [
    { key: "followers", label: "Total followers", icon: "bi-people-fill", color: "#1d4ed8", soft: "rgba(29,78,216,.12)" },
    { key: "reach", label: "Reach", icon: "bi-broadcast-pin", color: "#7c3aed", soft: "rgba(124,58,237,.12)" },
    { key: "engagement", label: "Engagement", icon: "bi-heart-fill", color: "#db2777", soft: "rgba(219,39,119,.12)" },
    { key: "engagementRate", label: "Engagement rate", icon: "bi-graph-up-arrow", color: "#059669", soft: "rgba(5,150,105,.12)", suffix: "%" },
];

const STATUS_COLORS: Record<string, { color: string; soft: string }> = {
    connected: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    enabled: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    active: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    approved: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    published: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    scheduled: { color: "#2563eb", soft: "rgba(37,99,235,.12)" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    paused: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    draft: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    disabled: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    failed: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
    error: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
    rejected: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
};

const DEFAULT_STATUS = { color: "#6b7280", soft: "rgba(107,114,128,.14)" };

function statusColor(status: string) {
    return STATUS_COLORS[(status || "").toLowerCase()] ?? DEFAULT_STATUS;
}

/* ---------- tiny presentational helpers ---------- */

function IconBadge({ icon, color, soft, size = 40 }: { icon: string; color: string; soft: string; size?: number }) {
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
            <i className="bi bi-circle-fill" style={{ fontSize: ".45rem" }} aria-hidden="true" />
            {status}
        </span>
    );
}

function CardTitle({ icon, color, soft, children }: { icon: string; color: string; soft: string; children: React.ReactNode }) {
    return (
        <h3 style={{ display: "flex", alignItems: "center", gap: ".55rem", margin: 0 }}>
            <IconBadge icon={icon} color={color} soft={soft} size={28} />
            {children}
        </h3>
    );
}

/* ---------- component ---------- */

export function Dashboard() {
    const [data, setData] = useState<Overview | null>(null);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        Promise.all([
            api.get<MetaOverview>("/integrations/meta/overview").catch(() => null),
            api.get<Overview>("/analytics/overview").catch(() => null),
        ]).then(([meta, base]) => {
            if (meta && base) {
                // Real FB/IG KPIs + DB-backed accounts/agents/pipeline
                setData({ ...base, kpis: meta.kpis });
            } else if (base) {
                setData(base);
            } else {
                setErr("Failed to load dashboard");
            }
        });
    }, []);

    if (err)
        return (
            <div className="card pill red" style={{ display: "inline-flex", alignItems: "center", gap: ".5rem" }}>
                <i className="bi bi-exclamation-triangle-fill" aria-hidden="true" />
                {err}
            </div>
        );
    if (!data) return <Spinner />;

    const k = data.kpis || { followers: 0, reach: 0, engagement: 0, impressions: 0, engagementRate: 0 };
    const accounts = data.accounts || [];
    const agents = data.agents || [];
    const postsByStatus = data.postsByStatus || {};
    const commentsByStatus = data.commentsByStatus || {};

    return (
        <>
            {/* KPI cards -------------------------------------------------- */}
            <div className="grid cols-4">
                {KPI_CARDS.map((c) => (
                    <div
                        key={c.key}
                        className="card stat"
                        style={{ borderTop: `3px solid ${c.color}`, display: "flex", alignItems: "center", gap: ".75rem" }}
                    >
                        <IconBadge icon={c.icon} color={c.color} soft={c.soft} />
                        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                            <span className="label">{c.label}</span>
                            <span className="value" style={{ color: c.color }}>
                                {k[c.key].toLocaleString()}
                                {c.suffix ?? ""}
                            </span>
                        </div>
                    </div>
                ))}
            </div>

            <div className="grid cols-2 mt-2">
                {/* Connected accounts ------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle icon="bi-link-45deg" color="#1d4ed8" soft="rgba(29,78,216,.12)">Connected accounts</CardTitle>
                        <Link to="/integrations" className="small" style={{ display: "inline-flex", alignItems: "center", gap: ".25rem" }}>
                            Manage <i className="bi bi-arrow-right-short" aria-hidden="true" />
                        </Link>
                    </div>

                    {accounts.length === 0 && (
                        <div className="muted small" style={{ padding: "1rem 0" }}>No accounts connected.</div>
                    )}

                    {accounts.map((a) => {
                        const c = statusColor(a.status);
                        return (
                            <div key={a.id} className="row" style={{ padding: ".6rem 0", borderBottom: "1px solid var(--line)" }}>
                                <span
                                    aria-hidden="true"
                                    style={{ width: 10, height: 10, borderRadius: "50%", background: c.color, flex: "0 0 auto" }}
                                />
                                <div>
                                    <div style={{ fontWeight: 600 }}>{a.name}</div>
                                    <div className="muted small">
                                        {a.handle} · {a.platform} · {a.followers.toLocaleString()} followers
                                    </div>
                                </div>
                                <div className="spacer" />
                                <StatusPill status={a.status} />
                            </div>
                        );
                    })}
                </div>

                {/* AI agents ---------------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle icon="bi-robot" color="#7c3aed" soft="rgba(124,58,237,.12)">AI agents</CardTitle>
                        <Link to="/agents" className="small" style={{ display: "inline-flex", alignItems: "center", gap: ".25rem" }}>
                            Manage <i className="bi bi-arrow-right-short" aria-hidden="true" />
                        </Link>
                    </div>

                    {agents.length === 0 && (
                        <div className="muted small" style={{ padding: "1rem 0" }}>No AI agents configured.</div>
                    )}

                    {agents.map((a) => (
                        <div key={a.id} className="row" style={{ padding: ".6rem 0", borderBottom: "1px solid var(--line)" }}>
                            <div>
                                <div style={{ fontWeight: 600 }}>{a.name}</div>
                                <div className="muted small">
                                    Mode: {a.mode} · {a.tasks_today} today · {a.success_rate}% success
                                </div>
                            </div>
                            <div className="spacer" />
                            <StatusPill status={a.enabled ? "enabled" : "disabled"} />
                        </div>
                    ))}
                </div>
            </div>

            {/* Pipeline snapshot ------------------------------------------ */}
            <div className="card mt-2" style={{ padding: "1.5rem 1.75rem" }}>
                <div className="card-header" style={{ marginBottom: "1rem" }}>
                    <CardTitle icon="bi-kanban-fill" color="#0891b2" soft="rgba(8,145,178,.12)">Pipeline snapshot</CardTitle>
                </div>

                <div className="grid cols-2" style={{ gap: "2.5rem" }}>
                    <div style={{ paddingRight: "1rem" }}>
                        <div
                            className="label small muted"
                            style={{ display: "flex", alignItems: "center", gap: ".4rem", marginBottom: ".85rem" }}
                        >
                            <i className="bi bi-file-earmark-post-fill" style={{ color: "#1d4ed8" }} aria-hidden="true" />
                            Posts by status
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: ".35rem" }}>
                            {Object.entries(postsByStatus).map(([s, v]) => (
                                <div
                                    key={s}
                                    className="row"
                                    style={{ padding: ".55rem .25rem", borderBottom: "1px solid var(--line)" }}
                                >
                                    <StatusPill status={s} />
                                    <span className="spacer" />
                                    <strong style={{ color: statusColor(s).color }}>{v}</strong>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div style={{ paddingRight: "1rem" }}>
                        <div
                            className="label small muted"
                            style={{ display: "flex", alignItems: "center", gap: ".4rem", marginBottom: ".85rem" }}
                        >
                            <i className="bi bi-chat-dots-fill" style={{ color: "#db2777" }} aria-hidden="true" />
                            Comments by status
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: ".35rem" }}>
                            {Object.entries(commentsByStatus).map(([s, v]) => (
                                <div
                                    key={s}
                                    className="row"
                                    style={{ padding: ".55rem .25rem", borderBottom: "1px solid var(--line)" }}
                                >
                                    <StatusPill status={s} />
                                    <span className="spacer" />
                                    <strong style={{ color: statusColor(s).color }}>{v}</strong>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
}