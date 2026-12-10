import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Agent {
    id: string; name: string; description: string; enabled: boolean;
    mode: "auto" | "human_review"; tasks_today: number; success_rate: number; last_run_at: string | null;
}

interface ScheduledPost {
    id: string;
    content: string;
    scheduled_for: string;
    status: string;
    platforms: string[];
    media_url: string | null;
    external_ids?: { program_area?: string; source?: string };
}

interface CalendarCurrent {
    theme: {
        monthName: string;
        programArea: string;
        themes: string[];
        hashtags: string[];
        postDays: number[];
        postHour: number;
    };
    upcomingSlots: Array<{
        scheduledFor: string;
        programArea: string;
        theme: string;
        hashtags: string[];
    }>;
    scheduledPosts: ScheduledPost[];
    programAreas: string[];
    allMonths: Array<{ monthName: string; programArea: string }>;
}

interface SchedulerStatus {
    running: boolean;
    lastRunAt: string | null;
    lastError: string | null;
    lastResult: { planned: number; published: number; errors: string[] } | null;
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

const PROGRAM_AREA_ICONS: Record<string, string> = {
    "Maternal Health Services": "bi-heart-pulse-fill",
    "Child Nutrition and Education": "bi-book-fill",
    "Community Advocacy and Campaigns": "bi-megaphone-fill",
    "Women Empowerment": "bi-gender-female",
};

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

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
function programAreaIcon(area: string) {
    return PROGRAM_AREA_ICONS[area] ?? "bi-stars";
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
function formatScheduled(iso: string) {
    return new Date(iso).toLocaleString(undefined, {
        month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
}

/* ---------- component ---------- */

export function Agents() {
    const [agents, setAgents] = useState<Agent[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [calendar, setCalendar] = useState<CalendarCurrent | null>(null);
    const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null);
    const [planning, setPlanning] = useState(false);
    const [schedulerBusy, setSchedulerBusy] = useState(false);
    const { user } = useAuth();
    const toast = useToast();
    const isAdmin = user?.role === "admin";

    async function load() {
        try { setAgents(await api.get<Agent[]>("/agents")); }
        catch (e: any) { toast.push(e.error, "error"); }
    }

    async function loadCalendar() {
        try {
            const [c, s] = await Promise.all([
                api.get<CalendarCurrent>("/agents/calendar/current"),
                api.get<SchedulerStatus>("/agents/scheduler/status"),
            ]);
            setCalendar(c);
            setScheduler(s);
        } catch {
            /* non-critical — don't spam toasts */
        }
    }

    useEffect(() => { load(); }, []);

    useEffect(() => {
        loadCalendar();
        const t = setInterval(loadCalendar, 30_000);
        return () => clearInterval(t);
    }, []);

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
            loadCalendar();
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setBusy(null); }
    }

    async function generatePlan() {
        if (!isAdmin) { toast.push("Admin only", "error"); return; }
        setPlanning(true);
        try {
            const r = await api.post<{ planned: number; published: number; errors: string[] }>(
                "/agents/calendar/plan",
                { daysAhead: 7 }
            );
            toast.push(`Plan generated · ${r.planned} scheduled, ${r.published} published`);
            await Promise.all([loadCalendar(), load()]);
        } catch (e: any) {
            toast.push(e.error, "error");
        } finally {
            setPlanning(false);
        }
    }

    async function toggleScheduler() {
        if (!isAdmin) { toast.push("Admin only", "error"); return; }
        setSchedulerBusy(true);
        try {
            const path = scheduler?.running
                ? "/agents/scheduler/stop"
                : "/agents/scheduler/start";
            await api.post(path, {});
            toast.push(scheduler?.running ? "Scheduler stopped" : "Scheduler started");
            await loadCalendar();
        } catch (e: any) {
            toast.push(e.error, "error");
        } finally {
            setSchedulerBusy(false);
        }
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

                /* ---- content calendar ---- */
                .ag-cal { padding: 1.25rem 1.5rem; margin-bottom: 1.1rem; }
                .ag-cal-head {
                    display: flex; align-items: flex-start; justify-content: space-between;
                    gap: 1rem; flex-wrap: wrap;
                }
                .ag-cal-title { display: flex; align-items: center; gap: .85rem; min-width: 0; }
                .ag-cal-icon {
                    width: 44px; height: 44px; border-radius: 12px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    background: rgba(37,99,235,.12); color: #2563eb; font-size: 1.2rem;
                }
                .ag-cal-title h3 { margin: 0; font-size: 1.05rem; line-height: 1.2; }
                .ag-cal-sub {
                    margin: .3rem 0 0; font-size: .8rem; color: var(--muted);
                    display: flex; align-items: center; gap: .5rem; flex-wrap: wrap;
                }
                .ag-cal-sub .dot { width: 3px; height: 3px; border-radius: 50%; background: var(--muted); opacity: .6; }

                .ag-pill {
                    display: inline-flex; align-items: center; gap: .35rem;
                    font-size: .72rem; font-weight: 600; padding: .2rem .6rem;
                    border-radius: 999px; white-space: nowrap;
                }
                .ag-pill.on  { color: #059669; background: rgba(5,150,105,.12); border: 1px solid rgba(5,150,105,.3); }
                .ag-pill.off { color: #dc2626; background: rgba(220,38,38,.1);  border: 1px solid rgba(220,38,38,.3); }
                .ag-pill.program { color: #7c3aed; background: rgba(124,58,237,.12); border: 1px solid rgba(124,58,237,.25); }

                .ag-cal-grid {
                    margin-top: 1.1rem; display: grid; gap: .9rem;
                    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
                }
                .ag-cal-block {
                    background: rgba(107,114,128,.06); border-radius: 12px;
                    padding: .85rem 1rem; display: flex; flex-direction: column; gap: .35rem;
                }
                .ag-cal-block-title {
                    font-size: .68rem; text-transform: uppercase; letter-spacing: .07em;
                    font-weight: 700; color: var(--muted);
                }
                .ag-cal-block-body { font-size: .82rem; line-height: 1.45; }
                .ag-cal-block-body strong { color: var(--text); }
                .ag-cal-hash {
                    font-size: .72rem; color: #2563eb; font-weight: 600;
                    word-break: break-word;
                }
                .ag-cal-days { display: flex; gap: .3rem; flex-wrap: wrap; }
                .ag-cal-day {
                    font-size: .68rem; font-weight: 700; padding: .18rem .5rem;
                    border-radius: 6px; background: rgba(37,99,235,.1); color: #2563eb;
                }

                .ag-cal-list { margin-top: 1rem; display: flex; flex-direction: column; gap: .4rem; }
                .ag-cal-row {
                    display: flex; align-items: flex-start; gap: .75rem;
                    padding: .55rem .75rem; border-radius: 10px;
                    background: rgba(107,114,128,.06);
                }
                .ag-cal-row-time {
                    font-size: .72rem; color: var(--muted); min-width: 120px;
                    font-variant-numeric: tabular-nums;
                }
                .ag-cal-row-body { flex: 1 1 auto; font-size: .8rem; line-height: 1.5; min-width: 0; }
                .ag-cal-row-area {
                    font-weight: 700; color: #7c3aed; margin-right: .4rem;
                }
                .ag-cal-row-platforms {
                    font-size: .7rem; color: var(--muted); white-space: nowrap;
                    display: inline-flex; align-items: center; gap: .25rem;
                }
                .ag-cal-empty {
                    padding: 1rem; text-align: center; font-size: .82rem;
                    color: var(--muted); font-style: italic;
                }
                .ag-cal-error {
                    margin-top: .85rem; font-size: .75rem; color: #dc2626;
                    display: flex; align-items: center; gap: .4rem;
                }
                .ag-cal-foot {
                    margin-top: .9rem; display: flex; align-items: center;
                    justify-content: space-between; gap: .5rem; flex-wrap: wrap;
                    font-size: .72rem; color: var(--muted);
                }

                @media (max-width: 640px) {
                    .ag-card { padding: 1.15rem 1.25rem; }
                    .ag-stats { gap: .9rem; }
                    .ag-cal { padding: 1.15rem 1.25rem; }
                    .ag-cal-row { flex-direction: column; gap: .3rem; }
                    .ag-cal-row-time { min-width: 0; }
                }
            `}</style>

            {/* ---------- Content Calendar ---------- */}
            {calendar && (
                <div className="card ag-cal">
                    <div className="ag-cal-head">
                        <div className="ag-cal-title">
                            <span className="ag-cal-icon" aria-hidden="true">
                                <i className={`bi ${programAreaIcon(calendar.theme.programArea)}`} />
                            </span>
                            <div>
                                <h3>Content calendar</h3>
                                <p className="ag-cal-sub">
                                    <span><strong>{calendar.theme.monthName}</strong> focus</span>
                                    <span className="dot" />
                                    <span className="ag-pill program">
                                        <i className={`bi ${programAreaIcon(calendar.theme.programArea)}`} aria-hidden="true" />
                                        {calendar.theme.programArea}
                                    </span>
                                    <span className="dot" />
                                    <span>
                                        Scheduler:{" "}
                                        <span className={`ag-pill ${scheduler?.running ? "on" : "off"}`}>
                                            <i className={`bi ${scheduler?.running ? "bi-check-circle-fill" : "bi-pause-circle-fill"}`} aria-hidden="true" />
                                            {scheduler?.running ? "running" : "stopped"}
                                        </span>
                                    </span>
                                </p>
                            </div>
                        </div>
                        <div className="ag-actions" style={{ paddingTop: 0 }}>
                            <button
                                type="button"
                                className="ag-btn ag-btn-primary"
                                onClick={generatePlan}
                                disabled={!isAdmin || planning}
                                title={!isAdmin ? "Admin only" : undefined}
                            >
                                <i className={`bi ${planning ? "bi-arrow-repeat ag-spin" : "bi-stars"}`} aria-hidden="true" />
                                {planning ? "Planning…" : "Generate plan now"}
                            </button>
                            <button
                                type="button"
                                className="ag-btn"
                                onClick={toggleScheduler}
                                disabled={!isAdmin || schedulerBusy}
                                title={!isAdmin ? "Admin only" : undefined}
                            >
                                <i
                                    className={`bi ${schedulerBusy
                                        ? "bi-arrow-repeat ag-spin"
                                        : scheduler?.running
                                            ? "bi-stop-circle"
                                            : "bi-play-circle"
                                        }`}
                                    aria-hidden="true"
                                />
                                {scheduler?.running ? "Stop auto-scheduler" : "Start auto-scheduler"}
                            </button>
                        </div>
                    </div>

                    {/* month snapshot */}
                    <div className="ag-cal-grid">
                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">Themes this month</span>
                            <div className="ag-cal-block-body">
                                <strong>{calendar.theme.themes[0]}</strong>
                                {calendar.theme.themes.length > 1 && (
                                    <> · {calendar.theme.themes.slice(1).join(" · ")}</>
                                )}
                            </div>
                        </div>
                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">Posting days</span>
                            <div className="ag-cal-days">
                                {calendar.theme.postDays.map((d) => (
                                    <span key={d} className="ag-cal-day">
                                        {DAY_LABELS[d] ?? d}
                                    </span>
                                ))}
                                <span className="ag-cal-day" style={{ background: "rgba(5,150,105,.12)", color: "#059669" }}>
                                    {calendar.theme.postHour}:00
                                </span>
                            </div>
                        </div>
                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">Hashtags</span>
                            <div className="ag-cal-hash">
                                {calendar.theme.hashtags.join(" ")}
                            </div>
                        </div>
                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">Program areas</span>
                            <div className="ag-cal-block-body" style={{ fontSize: ".76rem" }}>
                                {calendar.programAreas.join(" · ")}
                            </div>
                        </div>
                    </div>

                    {/* upcoming scheduled posts */}
                    <div className="ag-cal-list">
                        <div className="ag-cal-block-title">Upcoming scheduled posts</div>
                        {calendar.scheduledPosts.length === 0 ? (
                            <div className="ag-cal-empty">
                                No posts scheduled yet — click “Generate plan now” to fill the week.
                            </div>
                        ) : (
                            calendar.scheduledPosts.slice(0, 6).map((p) => (
                                <div key={p.id} className="ag-cal-row">
                                    <span className="ag-cal-row-time">
                                        <i className="bi bi-clock" aria-hidden="true" />{" "}
                                        {formatScheduled(p.scheduled_for)}
                                    </span>
                                    <span className="ag-cal-row-body">
                                        {p.external_ids?.program_area && (
                                            <span className="ag-cal-row-area">
                                                [{p.external_ids.program_area}]
                                            </span>
                                        )}
                                        {p.content.slice(0, 120)}
                                        {p.content.length > 120 ? "…" : ""}
                                    </span>
                                    <span className="ag-cal-row-platforms">
                                        {p.platforms.includes("facebook") && (
                                            <i className="bi bi-facebook" aria-hidden="true" />
                                        )}
                                        {p.platforms.includes("instagram") && (
                                            <i className="bi bi-instagram" aria-hidden="true" />
                                        )}
                                        {p.media_url && (
                                            <i className="bi bi-image" aria-hidden="true" />
                                        )}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>

                    {scheduler?.lastError && (
                        <div className="ag-cal-error">
                            <i className="bi bi-exclamation-triangle-fill" aria-hidden="true" />
                            {scheduler.lastError}
                        </div>
                    )}

                    {scheduler?.lastRunAt && (
                        <div className="ag-cal-foot">
                            <span>
                                Last scheduler run {relativeTime(scheduler.lastRunAt)}
                                {scheduler.lastResult && (
                                    <>
                                        {" · "}
                                        {scheduler.lastResult.planned} planned,{" "}
                                        {scheduler.lastResult.published} published
                                    </>
                                )}
                            </span>
                            {calendar.upcomingSlots.length > 0 && (
                                <span>
                                    {calendar.upcomingSlots.length} slot
                                    {calendar.upcomingSlots.length === 1 ? "" : "s"} queued
                                    for the next 14 days
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ---------- Agents summary ---------- */}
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

            {/* ---------- Agents grid ---------- */}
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