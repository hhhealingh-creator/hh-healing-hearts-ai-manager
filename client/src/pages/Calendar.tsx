import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Spinner } from "../components/Spinner";

interface Post { id: string; content: string; platforms: string[]; status: string; scheduled_for: string | null; published_at: string | null; }

/* ---------- config ---------- */

const STATUS_STYLES: Record<string, { color: string; soft: string; label: string; icon: string }> = {
    published: { color: "#059669", soft: "rgba(5,150,105,.12)", label: "Published", icon: "bi-check-circle-fill" },
    scheduled: { color: "#2563eb", soft: "rgba(37,99,235,.12)", label: "Scheduled", icon: "bi-clock-fill" },
    approved: { color: "#059669", soft: "rgba(5,150,105,.12)", label: "Approved", icon: "bi-check2-circle" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)", label: "Pending", icon: "bi-hourglass-split" },
    draft: { color: "#6b7280", soft: "rgba(107,114,128,.14)", label: "Draft", icon: "bi-pencil-fill" },
    failed: { color: "#dc2626", soft: "rgba(220,38,38,.12)", label: "Failed", icon: "bi-x-circle-fill" },
};

const DEFAULT_STATUS = { color: "#6b7280", soft: "rgba(107,114,128,.14)", label: "Unknown", icon: "bi-circle-fill" };

const PLATFORM_ICONS: Record<string, string> = {
    facebook: "bi-facebook",
    instagram: "bi-instagram",
    twitter: "bi-twitter-x",
    x: "bi-twitter-x",
    linkedin: "bi-linkedin",
    tiktok: "bi-tiktok",
    youtube: "bi-youtube",
    threads: "bi-threads",
    pinterest: "bi-pinterest",
    reddit: "bi-reddit",
    threads_app: "bi-threads",
};

function statusStyle(status: string) {
    return STATUS_STYLES[(status || "").toLowerCase()] ?? { ...DEFAULT_STATUS, label: status || "Unknown" };
}

/* ---------- component ---------- */

export function Calendar() {
    const [posts, setPosts] = useState<Post[] | null>(null);

    useEffect(() => {
        api.get<Post[]>("/posts").then(setPosts).catch(() => setPosts([]));
    }, []);

    if (!posts) return <Spinner />;

    const dated = posts.filter((p) => p.scheduled_for || p.published_at);

    const byDate = dated.reduce<Record<string, Post[]>>((acc, p) => {
        const d = new Date(p.scheduled_for || p.published_at!).toISOString().slice(0, 10);
        (acc[d] ||= []).push(p);
        return acc;
    }, {});

    const sortedDates = Object.keys(byDate).sort();
    const todayIso = new Date().toISOString().slice(0, 10);

    return (
        <div className="card cal-card">
            <style>{`
                .cal-card { padding: 1.5rem 1.75rem; }
                .cal-header {
                    display: flex; align-items: center; justify-content: space-between;
                    gap: 1rem; padding-bottom: 1.15rem; margin-bottom: .35rem;
                    border-bottom: 1px solid var(--line);
                }
                .cal-title { display: flex; align-items: center; gap: .85rem; min-width: 0; }
                .cal-title h3 { margin: 0; font-size: 1.05rem; line-height: 1.2; }
                .cal-subtitle {
                    margin: .2rem 0 0; font-size: .8rem; color: var(--muted);
                    display: flex; align-items: center; gap: .4rem; flex-wrap: wrap;
                }
                .cal-subtitle .cal-dot-sep {
                    width: 3px; height: 3px; border-radius: 50%;
                    background: var(--muted); opacity: .6; display: inline-block;
                }
                .cal-title-icon {
                    width: 42px; height: 42px; border-radius: 12px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    background: rgba(37,99,235,.12); color: #2563eb; font-size: 1.15rem;
                }

                .cal-timeline { padding: .35rem 0 0; }

                .cal-group {
                    display: grid; grid-template-columns: 150px 1fr; gap: 1.5rem;
                    padding: 1.15rem 0;
                }
                .cal-group + .cal-group { border-top: 1px dashed var(--line); }

                .cal-date {
                    position: relative; padding-left: 1.35rem; margin-left: .4rem;
                    border-left: 2px solid var(--line);
                }
                .cal-date-dot {
                    position: absolute; left: -7px; top: .45rem;
                    width: 12px; height: 12px; border-radius: 50%;
                    background: #2563eb; box-shadow: 0 0 0 4px rgba(37,99,235,.15);
                }
                .cal-date.is-today .cal-date-dot {
                    background: #059669; box-shadow: 0 0 0 4px rgba(5,150,105,.18);
                }
                .cal-date-weekday {
                    font-size: .7rem; letter-spacing: .08em; text-transform: uppercase;
                    color: var(--muted); font-weight: 600;
                }
                .cal-date.is-today .cal-date-weekday { color: #059669; }
                .cal-date-day {
                    font-size: .95rem; font-weight: 700; margin-top: .15rem; line-height: 1.25;
                }
                .cal-date-year { color: var(--muted); font-weight: 500; font-size: .8rem; }

                .cal-posts { display: flex; flex-direction: column; gap: .65rem; min-width: 0; }

                .cal-post {
                    background: var(--surface, #fff);
                    border: 1px solid var(--line);
                    border-radius: 12px;
                    padding: .8rem 1rem;
                    transition: border-color .15s ease, box-shadow .15s ease;
                }
                .cal-post:hover {
                    border-color: rgba(37,99,235,.35);
                    box-shadow: 0 4px 14px rgba(15,23,42,.06);
                }

                .cal-post-top {
                    display: flex; align-items: center; gap: .55rem;
                    flex-wrap: wrap; margin-bottom: .5rem;
                }
                .cal-status {
                    display: inline-flex; align-items: center; gap: .35rem;
                    padding: .18rem .6rem; border-radius: 999px;
                    font-size: .72rem; font-weight: 600; line-height: 1.4;
                    white-space: nowrap;
                }
                .cal-time {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .76rem; color: var(--muted);
                }
                .cal-post-spacer { flex: 1 1 auto; }
                .cal-platforms { display: inline-flex; gap: .3rem; }

                .cal-platform {
                    width: 25px; height: 25px; border-radius: 7px;
                    display: inline-flex; align-items: center; justify-content: center;
                    background: rgba(107,114,128,.1); color: #4b5563; font-size: .8rem;
                }

                .cal-content {
                    margin: 0; font-size: .87rem; line-height: 1.55;
                    color: var(--text, #1f2937); overflow-wrap: anywhere;
                }

                .cal-empty {
                    display: flex; flex-direction: column; align-items: center;
                    justify-content: center; gap: .6rem;
                    padding: 3rem 1rem; color: var(--muted); text-align: center;
                }
                .cal-empty i { font-size: 2.1rem; opacity: .45; }

                @media (max-width: 640px) {
                    .cal-card { padding: 1.25rem; }
                    .cal-group { grid-template-columns: 1fr; gap: .75rem; padding: .9rem 0; }
                    .cal-date { padding-left: 0; margin-left: 0; border-left: none; }
                    .cal-date-dot { display: none; }
                }
            `}</style>

            <div className="cal-header">
                <div className="cal-title">
                    <span className="cal-title-icon" aria-hidden="true">
                        <i className="bi bi-calendar3" />
                    </span>
                    <div>
                        <h3>Scheduled &amp; published</h3>
                        <p className="cal-subtitle">
                            <span>{dated.length} {dated.length === 1 ? "entry" : "entries"}</span>
                            <span className="cal-dot-sep" />
                            <span>{sortedDates.length} {sortedDates.length === 1 ? "day" : "days"}</span>
                        </p>
                    </div>
                </div>
            </div>

            {sortedDates.length === 0 && (
                <div className="cal-empty">
                    <i className="bi bi-calendar-x" aria-hidden="true" />
                    <div>
                        <div style={{ fontWeight: 600 }}>Nothing scheduled yet</div>
                        <div className="small">Scheduled and published posts will show up here.</div>
                    </div>
                </div>
            )}

            {sortedDates.length > 0 && (
                <div className="cal-timeline">
                    {sortedDates.map((d) => {
                        const dateObj = new Date(`${d}T00:00:00`);
                        const isToday = d === todayIso;
                        const weekday = isToday
                            ? "Today"
                            : dateObj.toLocaleDateString(undefined, { weekday: "long" });
                        const dayLabel = dateObj.toLocaleDateString(undefined, { month: "short", day: "numeric" });
                        const isSameYear = dateObj.getFullYear() === new Date().getFullYear();

                        return (
                            <div className="cal-group" key={d}>
                                <div className={`cal-date${isToday ? " is-today" : ""}`}>
                                    <span className="cal-date-dot" aria-hidden="true" />
                                    <div className="cal-date-weekday">{weekday}</div>
                                    <div className="cal-date-day">
                                        {dayLabel}
                                        {!isSameYear && (
                                            <span className="cal-date-year">, {dateObj.getFullYear()}</span>
                                        )}
                                    </div>
                                </div>

                                <div className="cal-posts">
                                    {byDate[d].map((p) => {
                                        const s = statusStyle(p.status);
                                        const when = p.scheduled_for || p.published_at!;
                                        const time = new Date(when).toLocaleTimeString(undefined, {
                                            hour: "numeric",
                                            minute: "2-digit",
                                        });
                                        const platforms = p.platforms || [];

                                        return (
                                            <div className="cal-post" key={p.id}>
                                                <div className="cal-post-top">
                                                    <span
                                                        className="cal-status"
                                                        style={{
                                                            color: s.color,
                                                            background: s.soft,
                                                            border: `1px solid ${s.color}33`,
                                                        }}
                                                    >
                                                        <i className={`bi ${s.icon}`} aria-hidden="true" />
                                                        {s.label}
                                                    </span>

                                                    <span className="cal-time">
                                                        <i className="bi bi-clock" aria-hidden="true" />
                                                        {time}
                                                    </span>

                                                    <span className="cal-post-spacer" />

                                                    <div className="cal-platforms">
                                                        {platforms.map((x, i) => (
                                                            <span
                                                                key={`${x}-${i}`}
                                                                className="cal-platform"
                                                                title={x}
                                                            >
                                                                <i
                                                                    className={`bi ${PLATFORM_ICONS[x.toLowerCase()] ?? "bi-globe"}`}
                                                                    aria-hidden="true"
                                                                />
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>

                                                <p className="cal-content" title={p.content}>
                                                    {p.content.length > 140 ? `${p.content.slice(0, 140)}…` : p.content}
                                                </p>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}