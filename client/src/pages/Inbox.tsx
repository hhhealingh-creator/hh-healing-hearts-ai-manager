import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Comment {
    id: string; author: string; message: string; platform: string;
    status: string; category: string | null; reply: string | null; assigned_to: string | null; created_at: string;
}

const ESCALATE_CATEGORIES = ["sensitive", "complaint", "medical", "donation", "beneficiary"];

type FilterKey = "all" | "new" | "escalated" | "auto_replied" | "resolved";

const FILTERS: Array<{ key: FilterKey; label: string; icon: string }> = [
    { key: "all", label: "All", icon: "bi-inboxes-fill" },
    { key: "new", label: "New", icon: "bi-envelope-fill" },
    { key: "escalated", label: "Escalated", icon: "bi-exclamation-triangle-fill" },
    { key: "auto_replied", label: "Auto-replied", icon: "bi-robot" },
    { key: "resolved", label: "Resolved", icon: "bi-check-circle-fill" },
];

const STATUS_STYLES: Record<string, { color: string; soft: string; label: string; icon: string }> = {
    new: { color: "#2563eb", soft: "rgba(37,99,235,.12)", label: "New", icon: "bi-envelope-fill" },
    escalated: { color: "#dc2626", soft: "rgba(220,38,38,.12)", label: "Escalated", icon: "bi-exclamation-triangle-fill" },
    auto_replied: { color: "#7c3aed", soft: "rgba(124,58,237,.12)", label: "Auto-replied", icon: "bi-robot" },
    resolved: { color: "#059669", soft: "rgba(5,150,105,.12)", label: "Resolved", icon: "bi-check-circle-fill" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)", label: "Pending", icon: "bi-hourglass-split" },
};

const DEFAULT_STATUS = { color: "#6b7280", soft: "rgba(107,114,128,.14)", label: "Unknown", icon: "bi-circle-fill" };

const PLATFORM_ICONS: Record<string, string> = {
    facebook: "bi-facebook", instagram: "bi-instagram", twitter: "bi-twitter-x", x: "bi-twitter-x",
    linkedin: "bi-linkedin", tiktok: "bi-tiktok", youtube: "bi-youtube", threads: "bi-threads",
    pinterest: "bi-pinterest", reddit: "bi-reddit",
};

const AVATAR_COLORS = ["#1d4ed8", "#7c3aed", "#db2777", "#059669", "#d97706", "#0891b2", "#dc2626", "#4f46e5"];

function statusStyle(status: string) {
    return STATUS_STYLES[(status || "").toLowerCase()] ?? { ...DEFAULT_STATUS, label: status || "Unknown" };
}
function initials(name: string) {
    const parts = (name || "?").trim().split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}
function avatarColor(name: string) {
    let h = 0;
    for (const ch of name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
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

export function Inbox() {
    const [comments, setComments] = useState<Comment[] | null>(null);
    const [filter, setFilter] = useState<FilterKey>("all");
    const [busyId, setBusyId] = useState<string | null>(null);
    const toast = useToast();

    async function load() {
        try { setComments(await api.get<Comment[]>("/comments")); }
        catch (e: any) { toast.push(e.error, "error"); }
    }
    useEffect(() => { load(); }, []);

    const counts = useMemo<Record<FilterKey, number>>(() => {
        const base: Record<FilterKey, number> = {
            all: comments?.length ?? 0, new: 0, escalated: 0, auto_replied: 0, resolved: 0,
        };
        for (const c of comments ?? []) {
            if (c.status === "new" || c.status === "escalated" || c.status === "auto_replied" || c.status === "resolved") {
                base[c.status as FilterKey]++;
            }
        }
        return base;
    }, [comments]);

    if (!comments) return <Spinner />;

    const filtered = filter === "all" ? comments : comments.filter((c) => c.status === filter);

    async function suggest(c: Comment) {
        setBusyId(c.id);
        try {
            const r = await api.post<{ suggestion: string }>(`/comments/${c.id}/suggest`, {});
            await api.post(`/comments/${c.id}/reply`, { reply: r.suggestion });
            toast.push("AI reply sent");
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setBusyId(null); }
    }

    async function resolve(c: Comment) {
        try {
            await api.patch(`/comments/${c.id}`, { status: "resolved" });
            toast.push("Marked resolved");
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
    }

    return (
        <div className="card inbox-card">
            <style>{`
                .inbox-card { padding: 1.5rem 1.75rem; }

                .inbox-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-bottom: 1.15rem; }
                .inbox-title { display: flex; align-items: center; gap: .85rem; min-width: 0; }
                .inbox-title h3 { margin: 0; font-size: 1.05rem; line-height: 1.2; }
                .inbox-title-icon {
                    width: 42px; height: 42px; border-radius: 12px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    background: rgba(37,99,235,.12); color: #2563eb; font-size: 1.15rem;
                }
                .inbox-subtitle {
                    margin: .25rem 0 0; font-size: .8rem; color: var(--muted);
                    display: flex; align-items: center; gap: .5rem; flex-wrap: wrap;
                }
                .inbox-subtitle .dot { width: 3px; height: 3px; border-radius: 50%; background: var(--muted); opacity: .6; }
                .inbox-subtitle strong { color: var(--text); font-weight: 600; }

                .inbox-tabs {
                    display: flex; gap: .4rem; flex-wrap: wrap;
                    padding: .85rem 0;
                    border-top: 1px solid var(--line); border-bottom: 1px solid var(--line);
                }
                .inbox-tab {
                    display: inline-flex; align-items: center; gap: .4rem;
                    padding: .42rem .8rem; border-radius: 999px;
                    border: 1px solid var(--line); background: transparent; color: var(--muted);
                    font-size: .8rem; font-weight: 600; line-height: 1; cursor: pointer;
                    transition: color .15s ease, border-color .15s ease, background .15s ease, box-shadow .15s ease;
                }
                .inbox-tab:hover { color: var(--text); border-color: rgba(37,99,235,.35); }
                .inbox-tab.is-active {
                    background: #2563eb; border-color: #2563eb; color: #fff;
                    box-shadow: 0 4px 12px rgba(37,99,235,.25);
                }
                .inbox-tab i { font-size: .82rem; }
                .inbox-tab-count {
                    min-width: 20px; padding: 0 .35rem; border-radius: 999px;
                    background: rgba(107,114,128,.15); color: inherit;
                    font-size: .68rem; font-weight: 700; line-height: 18px; text-align: center;
                }
                .inbox-tab.is-active .inbox-tab-count { background: rgba(255,255,255,.25); color: #fff; }

                .inbox-list { display: flex; flex-direction: column; }

                .inbox-item {
                    display: grid; grid-template-columns: 42px 1fr; gap: 1rem;
                    padding: 1.1rem .25rem;
                }
                .inbox-item + .inbox-item { border-top: 1px solid var(--line); }
                .inbox-item.is-escalated { background: linear-gradient(90deg, rgba(220,38,38,.045), transparent 70%); }

                .inbox-avatar {
                    width: 42px; height: 42px; border-radius: 50%;
                    display: inline-flex; align-items: center; justify-content: center;
                    font-weight: 700; font-size: .82rem; letter-spacing: .02em; flex: 0 0 auto;
                }

                .inbox-main { min-width: 0; }

                .inbox-meta { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; margin-bottom: .4rem; }
                .inbox-author { font-size: .92rem; }
                .inbox-platform, .inbox-category, .inbox-assignee {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .72rem; padding: .16rem .5rem; border-radius: 999px;
                    background: rgba(107,114,128,.1); color: #4b5563;
                    font-weight: 600; white-space: nowrap; text-transform: capitalize;
                }
                .inbox-category { background: rgba(37,99,235,.1); color: #2563eb; }
                .inbox-assignee { background: rgba(124,58,237,.1); color: #7c3aed; }
                .inbox-status {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .72rem; padding: .16rem .55rem; border-radius: 999px;
                    font-weight: 600; white-space: nowrap;
                }
                .inbox-spacer { flex: 1 1 auto; }
                .inbox-time { font-size: .76rem; color: var(--muted); white-space: nowrap; }

                .inbox-message { margin: 0 0 .65rem; font-size: .88rem; line-height: 1.55; overflow-wrap: anywhere; }

                .inbox-reply {
                    border-left: 3px solid rgba(124,58,237,.5);
                    background: rgba(124,58,237,.06);
                    border-radius: 8px; padding: .6rem .85rem; margin-bottom: .7rem;
                }
                .inbox-reply-head {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .68rem; font-weight: 700; letter-spacing: .05em;
                    text-transform: uppercase; color: #7c3aed; margin-bottom: .25rem;
                }
                .inbox-reply-body { font-size: .85rem; line-height: 1.5; overflow-wrap: anywhere; }

                .inbox-actions { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; }
                .inbox-btn {
                    display: inline-flex; align-items: center; gap: .4rem;
                    padding: .42rem .8rem; border-radius: 9px; font-size: .8rem; font-weight: 600;
                    border: 1px solid var(--line); background: transparent; color: var(--text);
                    cursor: pointer; transition: color .15s ease, border-color .15s ease, background .15s ease;
                }
                .inbox-btn:hover { border-color: rgba(37,99,235,.4); color: #2563eb; background: rgba(37,99,235,.06); }
                .inbox-btn:disabled { opacity: .6; cursor: progress; }
                .inbox-btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
                .inbox-btn-primary:hover { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
                .inbox-resolved-note {
                    display: inline-flex; align-items: center; gap: .35rem;
                    font-size: .8rem; font-weight: 600; color: #059669;
                }

                .inbox-empty {
                    display: flex; flex-direction: column; align-items: center; gap: .5rem;
                    padding: 3rem 1rem; text-align: center; color: var(--muted);
                }
                .inbox-empty i { font-size: 2rem; opacity: .45; }
                .inbox-empty-title { font-weight: 600; color: var(--text); }

                .inbox-spin { animation: inbox-spin .9s linear infinite; }
                @keyframes inbox-spin { to { transform: rotate(360deg); } }

                @media (max-width: 640px) {
                    .inbox-card { padding: 1.25rem; }
                    .inbox-item { grid-template-columns: 34px 1fr; gap: .7rem; padding: .95rem 0; }
                    .inbox-avatar { width: 34px; height: 34px; font-size: .75rem; }
                }
            `}</style>

            <div className="inbox-header">
                <div className="inbox-title">
                    <span className="inbox-title-icon" aria-hidden="true">
                        <i className="bi bi-inboxes-fill" />
                    </span>
                    <div>
                        <h3>Unified inbox</h3>
                        <p className="inbox-subtitle">
                            <span><strong>{counts.all}</strong> {counts.all === 1 ? "conversation" : "conversations"}</span>
                            {counts.new > 0 && <><span className="dot" /><span><strong>{counts.new}</strong> new</span></>}
                            {counts.escalated > 0 && <><span className="dot" /><span><strong>{counts.escalated}</strong> escalated</span></>}
                        </p>
                    </div>
                </div>
            </div>

            <div className="inbox-tabs" role="tablist" aria-label="Filter comments">
                {FILTERS.map((f) => {
                    const active = filter === f.key;
                    return (
                        <button
                            key={f.key}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className={`inbox-tab${active ? " is-active" : ""}`}
                            onClick={() => setFilter(f.key)}
                        >
                            <i className={`bi ${f.icon}`} aria-hidden="true" />
                            <span>{f.label}</span>
                            <span className="inbox-tab-count">{counts[f.key]}</span>
                        </button>
                    );
                })}
            </div>

            {filtered.length === 0 ? (
                <div className="inbox-empty">
                    <i className="bi bi-chat-square-dots" aria-hidden="true" />
                    <div className="inbox-empty-title">
                        {filter === "all" ? "Inbox is empty" : `No ${filter.replace("_", " ")} comments`}
                    </div>
                    <div className="small">
                        {filter === "all"
                            ? "New comments from your connected platforms will appear here."
                            : "Try a different filter to see more conversations."}
                    </div>
                </div>
            ) : (
                <div className="inbox-list">
                    {filtered.map((c) => {
                        const isEscalated = ESCALATE_CATEGORIES.includes(c.category || "");
                        const s = statusStyle(c.status);
                        const aColor = avatarColor(c.author);
                        const platformIcon = PLATFORM_ICONS[(c.platform || "").toLowerCase()] ?? "bi-globe";
                        const busy = busyId === c.id;

                        return (
                            <article key={c.id} className={`inbox-item${isEscalated ? " is-escalated" : ""}`}>
                                <div
                                    className="inbox-avatar"
                                    style={{ background: `${aColor}1f`, color: aColor }}
                                    aria-hidden="true"
                                >
                                    {initials(c.author)}
                                </div>

                                <div className="inbox-main">
                                    <div className="inbox-meta">
                                        <strong className="inbox-author">{c.author}</strong>

                                        <span className="inbox-platform" title={c.platform}>
                                            <i className={`bi ${platformIcon}`} aria-hidden="true" />
                                            {c.platform}
                                        </span>

                                        {c.category && (
                                            <span className="inbox-category">
                                                <i className="bi bi-tag-fill" aria-hidden="true" />
                                                {c.category}
                                            </span>
                                        )}

                                        <span
                                            className="inbox-status"
                                            style={{ color: s.color, background: s.soft, border: `1px solid ${s.color}33` }}
                                        >
                                            <i className={`bi ${s.icon}`} aria-hidden="true" />
                                            {s.label}
                                        </span>

                                        {c.assigned_to && (
                                            <span className="inbox-assignee">
                                                <i className="bi bi-person-fill" aria-hidden="true" />
                                                {c.assigned_to}
                                            </span>
                                        )}

                                        <span className="inbox-spacer" />

                                        <time
                                            className="inbox-time"
                                            dateTime={c.created_at}
                                            title={new Date(c.created_at).toLocaleString()}
                                        >
                                            {relativeTime(c.created_at)}
                                        </time>
                                    </div>

                                    <p className="inbox-message">{c.message}</p>

                                    {c.reply && (
                                        <div className="inbox-reply">
                                            <div className="inbox-reply-head">
                                                <i className="bi bi-reply-fill" aria-hidden="true" />
                                                Reply
                                            </div>
                                            <div className="inbox-reply-body">{c.reply}</div>
                                        </div>
                                    )}

                                    <div className="inbox-actions">
                                        {c.status !== "resolved" ? (
                                            <>
                                                <button
                                                    type="button"
                                                    className="inbox-btn inbox-btn-primary"
                                                    onClick={() => suggest(c)}
                                                    disabled={busy}
                                                >
                                                    <i
                                                        className={`bi ${busy ? "bi-arrow-repeat inbox-spin" : "bi-stars"}`}
                                                        aria-hidden="true"
                                                    />
                                                    {busy ? "Suggesting…" : "Suggest AI reply"}
                                                </button>
                                                <button type="button" className="inbox-btn" onClick={() => resolve(c)}>
                                                    <i className="bi bi-check2-circle" aria-hidden="true" />
                                                    Mark resolved
                                                </button>
                                            </>
                                        ) : (
                                            <span className="inbox-resolved-note">
                                                <i className="bi bi-check-circle-fill" aria-hidden="true" />
                                                Resolved
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
    );
}