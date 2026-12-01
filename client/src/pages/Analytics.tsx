import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Spinner } from "../components/Spinner";
import { useToast } from "../components/Toast";

interface Overview {
    kpis: { followers: number; reach: number; engagement: number; impressions: number; engagementRate: number };
    postsByStatus: Record<string, number>;
    commentsByStatus: Record<string, number>;
    commentsByCategory: Record<string, number>;
    recent: Array<{ id: string; content: string; metrics: any; platforms: string[] }>;
}

interface MetaOverview {
    kpis: Overview["kpis"];
    recent: Array<{ id: string; content: string; platform: string; createdTime: string; metrics: any }>;
    facebook: any | null;
    instagram: any | null;
}

/* ---------- config ---------- */

type KpiKey = keyof Overview["kpis"];

const KPI_CARDS: Array<{ key: KpiKey; label: string; icon: string; color: string; soft: string }> = [
    { key: "followers", label: "Followers", icon: "bi-people-fill", color: "#1d4ed8", soft: "rgba(29,78,216,.12)" },
    { key: "reach", label: "Reach", icon: "bi-broadcast-pin", color: "#7c3aed", soft: "rgba(124,58,237,.12)" },
    { key: "engagement", label: "Engagement", icon: "bi-heart-fill", color: "#db2777", soft: "rgba(219,39,119,.12)" },
    { key: "impressions", label: "Impressions", icon: "bi-eye-fill", color: "#0891b2", soft: "rgba(8,145,178,.12)" },
];

const PLATFORM_ICONS: Record<string, string> = {
    facebook: "bi-facebook", instagram: "bi-instagram", twitter: "bi-twitter-x", x: "bi-twitter-x",
    linkedin: "bi-linkedin", tiktok: "bi-tiktok", youtube: "bi-youtube", threads: "bi-threads",
    pinterest: "bi-pinterest", reddit: "bi-reddit",
};

const METRICS: Array<{ key: string; label: string; icon: string; color: string }> = [
    { key: "likes", label: "Likes", icon: "bi-hand-thumbs-up-fill", color: "#2563eb" },
    { key: "comments", label: "Comments", icon: "bi-chat-fill", color: "#7c3aed" },
    { key: "shares", label: "Shares", icon: "bi-share-fill", color: "#059669" },
    { key: "reach", label: "Reach", icon: "bi-eye-fill", color: "#db2777" },
];

/* ---------- component ---------- */

export function Analytics() {
    const [data, setData] = useState<Overview | null>(null);
    const [insight, setInsight] = useState<string>("");
    const [loading, setLoading] = useState(false);
    const toast = useToast();

    useEffect(() => {
        // Prefer live Meta data; fall back to the DB overview for post/comment counts.
        Promise.all([
            api.get<MetaOverview>("/integrations/meta/overview").catch(() => null),
            api.get<Overview>("/analytics/overview").catch(() => null),
        ]).then(([meta, base]) => {
            if (meta) {
                setData({
                    kpis: meta.kpis,
                    postsByStatus: base?.postsByStatus ?? {},
                    commentsByStatus: base?.commentsByStatus ?? {},
                    commentsByCategory: base?.commentsByCategory ?? {},
                    recent: (meta.recent || []).map((r) => ({
                        id: r.id,
                        content: r.content,
                        metrics: r.metrics,
                        platforms: [r.platform],
                    })),
                });
            } else if (base) {
                setData(base);
            } else {
                toast.push("Failed to load analytics", "error");
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!data) return <Spinner />;

    async function getInsights() {
        setLoading(true);
        try {
            const r = await api.post<{ insight: string; note?: string }>("/agents/analytics/insight", {});
            setInsight(r.insight + (r.note ? `\n\n(${r.note})` : ""));
        } catch (e: any) {
            toast.push(e.error, "error");
        } finally {
            setLoading(false);
        }
    }

    return (
        <>
            <style>{`
                .an-card { padding: 1.5rem 1.75rem; }

                .an-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
                .an-title { display: flex; align-items: center; gap: .85rem; min-width: 0; }
                .an-title h3 { margin: 0; font-size: 1.05rem; line-height: 1.2; }
                .an-subtitle { margin: .25rem 0 0; font-size: .8rem; color: var(--muted); }
                .an-title-icon {
                    width: 42px; height: 42px; border-radius: 12px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    font-size: 1.15rem;
                }
                .an-title-icon.insight { background: rgba(124,58,237,.12); color: #7c3aed; }
                .an-title-icon.recent  { background: rgba(8,145,178,.12);  color: #0891b2; }

                /* KPI cards */
                .an-kpi {
                    border-top: 3px solid transparent;
                    display: flex; align-items: center; gap: .85rem;
                }
                .an-kpi-icon {
                    width: 46px; height: 46px; border-radius: 14px; flex: 0 0 auto;
                    display: inline-flex; align-items: center; justify-content: center;
                    font-size: 1.2rem;
                }
                .an-kpi-body { display: flex; flex-direction: column; min-width: 0; }
                .an-kpi-label {
                    font-size: .74rem; text-transform: uppercase; letter-spacing: .07em;
                    font-weight: 600; color: var(--muted); margin-bottom: .15rem;
                }
                .an-kpi-value { font-size: 1.5rem; font-weight: 700; line-height: 1.2; }
                .an-kpi-rate {
                    font-size: .74rem; font-weight: 600; color: var(--muted);
                    display: inline-flex; align-items: center; gap: .25rem; margin-top: .15rem;
                }

                /* AI insights */
                .an-insight-body {
                    margin-top: 1.1rem; border-radius: 14px; padding: 1.15rem 1.25rem;
                    background: linear-gradient(135deg, rgba(124,58,237,.08), rgba(37,99,235,.05));
                    border: 1px solid rgba(124,58,237,.18);
                }
                .an-insight-text {
                    margin: 0; white-space: pre-wrap; font-family: inherit;
                    font-size: .9rem; line-height: 1.65; color: var(--text, #1f2937);
                }
                .an-insight-empty {
                    margin-top: 1.1rem; display: flex; align-items: center; gap: .9rem;
                    border-radius: 14px; padding: 1.1rem 1.25rem;
                    border: 1px dashed var(--line); color: var(--muted); font-size: .85rem;
                }
                .an-insight-empty i { font-size: 1.4rem; opacity: .6; }

                .an-btn {
                    display: inline-flex; align-items: center; gap: .45rem;
                    padding: .5rem .95rem; border-radius: 10px; font-size: .82rem; font-weight: 600;
                    border: 1px solid #7c3aed; background: #7c3aed; color: #fff;
                    cursor: pointer; transition: background .15s ease, box-shadow .15s ease, opacity .15s ease;
                }
                .an-btn:hover { background: #6d28d9; box-shadow: 0 4px 14px rgba(124,58,237,.3); }
                .an-btn:disabled { opacity: .65; cursor: progress; box-shadow: none; }

                .an-spin { animation: an-spin .9s linear infinite; }
                @keyframes an-spin { to { transform: rotate(360deg); } }

                /* Recent posts */
                .an-posts { display: flex; flex-direction: column; gap: .8rem; margin-top: 1.1rem; }
                .an-post {
                    border: 1px solid var(--line); border-radius: 12px; padding: .9rem 1.05rem;
                    transition: border-color .15s ease, box-shadow .15s ease;
                }
                .an-post:hover { border-color: rgba(8,145,178,.35); box-shadow: 0 4px 14px rgba(15,23,42,.06); }
                .an-post-content { margin: 0 0 .7rem; font-size: .88rem; line-height: 1.55; overflow-wrap: anywhere; }
                .an-post-footer { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
                .an-platform {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .72rem; padding: .16rem .5rem; border-radius: 999px;
                    background: rgba(107,114,128,.1); color: #4b5563;
                    font-weight: 600; text-transform: capitalize;
                }
                .an-post-spacer { flex: 1 1 auto; }
                .an-metric {
                    display: inline-flex; align-items: center; gap: .3rem;
                    font-size: .76rem; font-weight: 600; color: #4b5563;
                }
                .an-metric i { font-size: .78rem; }
                .an-metric strong { color: var(--text, #1f2937); font-weight: 700; }

                .an-empty {
                    display: flex; flex-direction: column; align-items: center; gap: .5rem;
                    padding: 2.5rem 1rem; text-align: center; color: var(--muted);
                }
                .an-empty i { font-size: 2rem; opacity: .45; }
                .an-empty-title { font-weight: 600; color: var(--text, #1f2937); }

                @media (max-width: 640px) {
                    .an-card { padding: 1.25rem; }
                    .an-kpi-value { font-size: 1.3rem; }
                }
            `}</style>

            {/* KPI cards -------------------------------------------------- */}
            <div className="grid cols-4">
                {KPI_CARDS.map((c) => (
                    <div
                        key={c.key}
                        className="card an-kpi"
                        style={{ borderTopColor: c.color }}
                    >
                        <span className="an-kpi-icon" style={{ background: c.soft, color: c.color }} aria-hidden="true">
                            <i className={`bi ${c.icon}`} />
                        </span>
                        <div className="an-kpi-body">
                            <span className="an-kpi-label">{c.label}</span>
                            <span className="an-kpi-value" style={{ color: c.color }}>
                                {data.kpis[c.key].toLocaleString()}
                            </span>
                            {c.key === "engagement" && (
                                <span className="an-kpi-rate">
                                    <i className="bi bi-graph-up-arrow" aria-hidden="true" />
                                    {data.kpis.engagementRate}% rate
                                </span>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            {/* AI insights ------------------------------------------------ */}
            <div className="card an-card mt-2">
                <div className="an-header">
                    <div className="an-title">
                        <span className="an-title-icon insight" aria-hidden="true">
                            <i className="bi bi-stars" />
                        </span>
                        <div>
                            <h3>AI insights</h3>
                            <p className="an-subtitle">Personalised recommendations from your current metrics.</p>
                        </div>
                    </div>
                    <button type="button" className="an-btn" onClick={getInsights} disabled={loading}>
                        <i
                            className={`bi ${loading ? "bi-arrow-repeat an-spin" : "bi-stars"}`}
                            aria-hidden="true"
                        />
                        {loading ? "Thinking…" : "Generate"}
                    </button>
                </div>

                {insight ? (
                    <div className="an-insight-body">
                        <pre className="an-insight-text">{insight}</pre>
                    </div>
                ) : (
                    <div className="an-insight-empty">
                        <i className="bi bi-lightbulb" aria-hidden="true" />
                        <span>Click <strong>Generate</strong> to receive AI-powered recommendations from your current metrics.</span>
                    </div>
                )}
            </div>

            {/* Recent published posts ------------------------------------- */}
            <div className="card an-card mt-2">
                <div className="an-header">
                    <div className="an-title">
                        <span className="an-title-icon recent" aria-hidden="true">
                            <i className="bi bi-clock-history" />
                        </span>
                        <div>
                            <h3>Recent published posts</h3>
                            <p className="an-subtitle">
                                {data.recent.length} {data.recent.length === 1 ? "post" : "posts"} with live metrics.
                            </p>
                        </div>
                    </div>
                </div>

                {data.recent.length === 0 ? (
                    <div className="an-empty">
                        <i className="bi bi-file-earmark-post" aria-hidden="true" />
                        <div className="an-empty-title">No posts returned</div>
                        <div className="small">Published posts and their metrics will appear here.</div>
                    </div>
                ) : (
                    <div className="an-posts">
                        {data.recent.map((p) => (
                            <article key={p.id} className="an-post">
                                <p className="an-post-content">{p.content}</p>
                                <div className="an-post-footer">
                                    {p.platforms.map((x) => (
                                        <span key={x} className="an-platform">
                                            <i
                                                className={`bi ${PLATFORM_ICONS[(x || "").toLowerCase()] ?? "bi-globe"}`}
                                                aria-hidden="true"
                                            />
                                            {x}
                                        </span>
                                    ))}
                                    <span className="an-post-spacer" />
                                    {METRICS.map((m) => (
                                        <span key={m.key} className="an-metric" title={m.label}>
                                            <i className={`bi ${m.icon}`} style={{ color: m.color }} aria-hidden="true" />
                                            <strong>{(p.metrics?.[m.key] ?? 0).toLocaleString()}</strong>
                                        </span>
                                    ))}
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </>
    );
}