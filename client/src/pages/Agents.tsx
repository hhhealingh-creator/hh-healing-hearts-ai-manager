import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Agent {
    id: string; name: string; description: string; enabled: boolean;
    mode: "auto" | "human_review"; tasks_today: number; success_rate: number; last_run_at: string | null;
}

/* ---------- config ---------- */

const AGENT_VISUALS: Record<string, { icon: string; color: string; soft: string }> = {
    publishing: { icon: "bi-send-fill", color: "#2563eb", soft: "rgba(37,99,235,.12)" },
    engagement: { icon: "bi-chat-heart-fill", color: "#db2777", soft: "rgba(219,39,119,.12)" },
};

const DEFAULT_VISUAL = { icon: "bi-robot", color: "#7c3aed", soft: "rgba(124,58,237,.12)" };

const MODE_STYLES: Record<string, { color: string; soft: string; icon: string; label: string }> = {
    auto: { color: "#059669", soft: "rgba(5,150,105,.12)", icon: "bi-lightning-charge-fill", label: "Auto" },
    human_review: { color: "#d97706", soft: "rgba(217,119,6,.14)", icon: "bi-person-check-fill", label: "Human review" },
};

function agentVisual(id: string) {
    return AGENT_VISUALS[id] ?? DEFAULT_VISUAL;
}
function modeStyle(mode: string) {
    return MODE_STYLES[mode] ?? { color: "#6b7280", soft: "rgba(107,114,128,.14)", icon: "bi-gear-fill", label: mode };
}
function successColor(rate: number) {
    if (rate >= 80) return "#059669";
    if (rate >= 50) return "#d97706";
    return "#dc2626";
}
function relativeTime(iso: string) {
    const diff = Date.now() - new Date(iso).getTime();
    const min = Math.floor(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day}d ago`;
    return new Date(iso).toLocaleDateString();
}

/* ---------- component ---------- */

export function Agents() {
    const [agents, setAgents] = useState<Agent[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const { user } = useAuth();
    const toast = useToast();
    const isAdmin = user?.role === "admin";

    async function load() {
        try { setAgents(await api.get<Agent[]>("/agents")); }
        catch (e: any) { toast.push(e.error, "error"); }
    }
    useEffect(() => { load(); }, []);

    if (!agents) return <Spinner />;

    async function toggle(a: Agent) {
        if (!isAdmin) { toast.push("Admin only", "error"); return; }
        try {
            await api.patch(`/agents/${a.id}`, { enabled: !a.enabled });
            toast.push(`${a.name} ${!a.enabled ? "enabled" : "disabled"}`);
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
    }

    async function run(id: "publishing" | "engagement") {
        setBusy(id);
        try {
            const res = await api.post<any>(`/agents/${id}/run`, {});
            toast.push(`Ran ${id} agent · ${res.processed} processed`);
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setBusy(null); }
    }

    const enabledCount = agents.filter((a) => a.enabled).length;

    return (
        <>
            <style>{`
                .ag-summary {
                    display: flex; align-items: center; justify-content: space-between;
                    gap: 1rem; flex-wrap: wrap; margin-bottom: 1.1rem;
                }
                .ag-summary-title { display: flex; align-items: center; gap: .85rem; min-width: 0; }
                .ag-summary-title h3 { margin: 0; font-size: 1.05rem; line-height: 1.2; }
                .ag-summary-icon {
                    width: 42px; height: 42px; border-radius: 12px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    background: rgba(124,58,237,.12); color: #7c3aed; font-size: 1.15rem;
                }
                .ag-summary-sub {
                    margin: .25rem 0 0; font-size: .8rem; color: var(--muted);
                    display: flex; align-items: center; gap: .5rem; flex-wrap: wrap;
                }
                .ag-summary-sub .dot { width: 3px; height: 3px; border-radius: 50%; background: var(--muted); opacity: .6; }
                .ag-summary-sub strong { color: var(--text); font-weight: 600; }

                .ag-card {
                    padding: 1.35rem 1.5rem; display: flex; flex-direction: column; gap: .9rem;
                    transition: border-color .15s ease, box-shadow .15s ease;
                }
                .ag-card:hover { box-shadow: 0 6px 20px rgba(15,23,42,.07); }
                .ag-card.is-disabled { opacity: .78; }

                .ag-head { display: flex; align-items: flex-start; gap: .85rem; }
                .ag-icon {
                    width: 46px; height: 46px; border-radius: 14px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center; font-size: 1.25rem;
                }
                .ag-head-body { min-width: 0; flex: 1 1 auto; }
                .ag-name { margin: 0; font-size: 1rem; font-weight: 700; line-height: 1.25; }
                .ag-id { font-size: .72rem; color: var(--muted); margin-top: .1rem; }

                .ag-status {
                    display: inline-flex; align-items: center; gap: .35rem;
                    font-size: .72rem; font-weight: 600; padding: .2rem .6rem;
                    border-radius: 999px; white-space: nowrap;
                }
                .ag-status.on  { color: #059669; background: rgba(5,150,105,.12);  border: 1px solid rgba(5,150,105,.3); }
                .ag-status.off { color: #6b7280; background: rgba(107,114,128,.12); border: 1px solid rgba(107,114,128,.3); }

                .ag-desc { margin: 0; font-size: .85rem; line-height: 1.55; color: var(--muted); }

                .ag-stats { display: flex; gap: 1.25rem; flex-wrap: wrap; }
                .ag-stat { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
                .ag-stat-label {
                    font-size: .68rem; text-transform: uppercase; letter-spacing: .07em;
                    font-weight: 600; color: var(--muted);
                }
                .ag-stat-value {
                    font-size: .95rem; font-weight: 700;
                    display: inline-flex; align-items: center; gap: .35rem;
                }

                .ag-bar {
                    height: 6px; border-radius: 999px; overflow: hidden;
                    background: rgba(107,114,128,.15);
                }
                .ag-bar-fill { height: 100%; border-radius: 999px; transition: width .3s ease; }

                .ag-tags { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
                .ag-tag {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .72rem; font-weight: 600; padding: .18rem .55rem;
                    border-radius: 999px; white-space: nowrap;
                }
                .ag-meta { font-size: .74rem; color: var(--muted); display: inline-flex; align-items: center; gap: .3rem; }

                .ag-actions { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; padding-top: .3rem; }
                .ag-btn {
                    display: inline-flex; align-items: center; gap: .4rem;
                    padding: .48rem .9rem; border-radius: 9px; font-size: .8rem; font-weight: 600;
                    border: 1px solid var(--line); background: transparent; color: var(--text);
                    cursor: pointer; transition: color .15s ease, border-color .15s ease, background .15s ease, opacity .15s ease;
                }
                .ag-btn:hover:not(:disabled) { border-color: rgba(37,99,235,.4); color: #2563eb; background: rgba(37,99,235,.06); }
                .ag-btn:disabled { opacity: .55; cursor: not-allowed; }
                .ag-btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
                .ag-btn-primary:hover:not(:disabled) { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
                .ag-actions-spacer { flex: 1 1 auto; }

                .ag-spin { animation: ag-spin .9s linear infinite; }
                @keyframes ag-spin { to { transform: rotate(360deg); } }

                .ag-empty {
                    display: flex; flex-direction: column; align-items: center; gap: .5rem;
                    padding: 3rem 1rem; text-align: center; color: var(--muted);
                }
                .ag-empty i { font-size: 2.1rem; opacity: .45; }
                .ag-empty-title { font-weight: 600; color: var(--text); }

                @media (max-width: 640px) {
                    .ag-card { padding: 1.15rem 1.25rem; }
                    .ag-stats { gap: .9rem; }
                }
            `}</style>

            <div className="ag-summary">
                <div className="ag-summary-title">
                    <span className="ag-summary-icon" aria-hidden="true">
                        <i className="bi bi-robot" />
                    </span>
                    <div>
                        <h3>AI agents</h3>
                        <p className="ag-summary-sub">
                            <span><strong>{agents.length}</strong> {agents.length === 1 ? "agent" : "agents"}</span>
                            <span className="dot" />
                            <span><strong>{enabledCount}</strong> enabled</span>
                            {!isAdmin && (
                                <><span className="dot" /><span>read-only · admin required to toggle</span></>
                            )}
                        </p>
                    </div>
                </div>
            </div>

            {agents.length === 0 ? (
                <div className="card">
                    <div className="ag-empty">
                        <i className="bi bi-robot" aria-hidden="true" />
                        <div className="ag-empty-title">No agents configured</div>
                        <div className="small">Automation agents will appear here once created.</div>
                    </div>
                </div>
            ) : (
                <div className="grid cols-2">
                    {agents.map((a) => {
                        const v = agentVisual(a.id);
                        const m = modeStyle(a.mode);
                        const rateColor = successColor(a.success_rate);
                        const isRunning = busy === a.id;
                        const canRun = a.id === "publishing" || a.id === "engagement";

                        return (
                            <article key={a.id} className={`card ag-card${a.enabled ? "" : " is-disabled"}`}>
                                <div className="ag-head">
                                    <span className="ag-icon" style={{ background: v.soft, color: v.color }} aria-hidden="true">
                                        <i className={`bi ${v.icon}`} />
                                    </span>
                                    <div className="ag-head-body">
                                        <h3 className="ag-name">{a.name}</h3>
                                        <div className="ag-id">{a.id}</div>
                                    </div>
                                    <span className={`ag-status ${a.enabled ? "on" : "off"}`}>
                                        <i className={`bi ${a.enabled ? "bi-check-circle-fill" : "bi-pause-circle-fill"}`} aria-hidden="true" />
                                        {a.enabled ? "Enabled" : "Disabled"}
                                    </span>
                                </div>

                                <p className="ag-desc">{a.description}</p>

                                <div className="ag-stats">
                                    <div className="ag-stat">
                                        <span className="ag-stat-label">Tasks today</span>
                                        <span className="ag-stat-value">
                                            <i className="bi bi-list-task" style={{ color: v.color }} aria-hidden="true" />
                                            {a.tasks_today.toLocaleString()}
                                        </span>
                                    </div>
                                    <div className="ag-stat" style={{ flex: 1, minWidth: 120 }}>
                                        <span className="ag-stat-label">Success rate</span>
                                        <span className="ag-stat-value" style={{ color: rateColor }}>
                                            {a.success_rate}%
                                        </span>
                                        <div className="ag-bar" aria-hidden="true">
                                            <div
                                                className="ag-bar-fill"
                                                style={{ width: `${Math.max(0, Math.min(100, a.success_rate))}%`, background: rateColor }}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="ag-tags">
                                    <span className="ag-tag" style={{ color: m.color, background: m.soft }}>
                                        <i className={`bi ${m.icon}`} aria-hidden="true" />
                                        {m.label}
                                    </span>
                                    {a.last_run_at && (
                                        <span className="ag-meta" title={new Date(a.last_run_at).toLocaleString()}>
                                            <i className="bi bi-clock-history" aria-hidden="true" />
                                            Last run {relativeTime(a.last_run_at)}
                                        </span>
                                    )}
                                </div>

                                <div className="ag-actions">
                                    {canRun && (
                                        <button
                                            type="button"
                                            className="ag-btn ag-btn-primary"
                                            onClick={() => run(a.id as "publishing" | "engagement")}
                                            disabled={isRunning || !a.enabled}
                                            title={!a.enabled ? "Enable this agent to run it" : undefined}
                                        >
                                            <i
                                                className={`bi ${isRunning ? "bi-arrow-repeat ag-spin" : "bi-play-fill"}`}
                                                aria-hidden="true"
                                            />
                                            {isRunning ? "Running…" : "Run now"}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="ag-btn"
                                        onClick={() => toggle(a)}
                                        disabled={!isAdmin}
                                        title={!isAdmin ? "Admin only" : undefined}
                                    >
                                        <i
                                            className={`bi ${a.enabled ? "bi-pause-circle" : "bi-play-circle"}`}
                                            aria-hidden="true"
                                        />
                                        {a.enabled ? "Disable" : "Enable"}
                                    </button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </>
    );
}