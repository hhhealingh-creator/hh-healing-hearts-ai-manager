
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Spinner } from "../components/Spinner";
import { useToast } from "../components/Toast";

/* --------------------------------------------------------------------------
   TYPES
-------------------------------------------------------------------------- */

interface PostMetrics {
    likes?: number;
    comments?: number;
    shares?: number;
}

interface RecentPost {
    id: string;
    content: string;
    platform: string;
    createdTime: string;
    metrics: PostMetrics;
}

interface PlatformData {
    name?: string;
    username?: string;
    followers: number;
    views?: number;
    reach: number | null;
    impressions: number | null;
    engagement?: number | null;
    profileViews?: number | null;
    posts: Array<{
        id: string;
        content: string;
        createdTime: string;
        metrics: PostMetrics;
    }>;
}

interface MetaOverview {
    kpis: {
        followers: number;
        views: number;
        reach: number;
        engagement: number;
        impressions: number;
        engagementRate: number;
    };
    facebook: PlatformData | null;
    instagram: PlatformData | null;
    recent: RecentPost[];
    fetchedAt: string;
}

interface MetaOverviewResponse {
    success: boolean;
    message?: string;
    data: MetaOverview;
    fetchedAt: string;
    reconnectRequired?: boolean;
}

interface Overview {
    kpis: {
        followers: number;
        reach: number;
        engagement: number;
        impressions: number;
        engagementRate: number;
    };
    postsByStatus: Record<string, number>;
    commentsByStatus: Record<string, number>;
    commentsByCategory: Record<string, number>;
    recent: Array<{
        id: string;
        content: string;
        metrics: PostMetrics;
        platforms: string[];
    }>;
}

interface InsightMetric {
    name: string;
    period?: string;
    values?: Array<{
        value: number;
        end_time: string;
    }>;
    total_value?: {
        value: number;
    };
}

interface PlatformInsightResult {
    success: boolean;
    data?: InsightMetric[];
    error?: {
        message: string;
        reconnectRequired?: boolean;
    };
}

interface MetaInsightsResponse {
    success: boolean;
    fetchedAt?: string;
    facebook: PlatformInsightResult;
    instagram: PlatformInsightResult;
    reconnectRequired?: boolean;
}

interface DailyMetric {
    date: string;
    label: string;
    facebookViews: number | null;
    instagramReach: number | null;
}

/* --------------------------------------------------------------------------
   HELPERS
-------------------------------------------------------------------------- */

function formatNumber(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return "Unavailable";
    }

    return value.toLocaleString();
}

function getMetricSeries(
    metrics: InsightMetric[] | undefined,
    metricName: string
): Map<string, number> {
    const result = new Map<string, number>();

    const metric = metrics?.find(
        (item) => item.name === metricName
    );

    for (const item of metric?.values ?? []) {
        if (!item.end_time) continue;

        const date = item.end_time.slice(0, 10);

        result.set(
            date,
            (result.get(date) ?? 0) + (Number(item.value) || 0)
        );
    }

    return result;
}

function getDailyMetrics(
    response: MetaInsightsResponse | null
): DailyMetric[] {
    if (!response) return [];

    const facebookValues = getMetricSeries(
        response.facebook?.data,
        "page_media_view"
    );

    const instagramValues = getMetricSeries(
        response.instagram?.data,
        "reach"
    );

    const dates = new Set([
        ...facebookValues.keys(),
        ...instagramValues.keys(),
    ]);

    return Array.from(dates)
        .sort()
        .map((date) => ({
            date,
            label: new Date(`${date}T00:00:00`).toLocaleDateString(
                undefined,
                { day: "numeric", month: "short" }
            ),
            facebookViews: facebookValues.has(date)
                ? facebookValues.get(date)!
                : null,
            instagramReach: instagramValues.has(date)
                ? instagramValues.get(date)!
                : null,
        }));
}

/* --------------------------------------------------------------------------
   COMPONENT
-------------------------------------------------------------------------- */

export function Analytics() {
    const [metaData, setMetaData] = useState<MetaOverview | null>(null);
    const [baseData, setBaseData] = useState<Overview | null>(null);
    const [insightsData, setInsightsData] =
        useState<MetaInsightsResponse | null>(null);

    const [insight, setInsight] = useState("");
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [aiLoading, setAiLoading] = useState(false);
    const [lastUpdated, setLastUpdated] = useState<string | null>(null);

    const toast = useToast();

    /* ----------------------------------------------------------------------
       LOAD ANALYTICS
    ---------------------------------------------------------------------- */

    async function loadAnalytics(showMessage = false) {
        if (refreshing) return;

        setRefreshing(true);

        try {
            const [metaResponse, insightsResponse, baseResponse] =
                await Promise.all([
                    api.get<MetaOverviewResponse>(
                        "/integrations/meta/overview"
                    ).catch(() => null),

                    api.get<MetaInsightsResponse>(
                        "/integrations/meta/insights"
                    ).catch(() => null),

                    api.get<Overview>(
                        "/analytics/overview"
                    ).catch(() => null),
                ]);

            const overview =
                metaResponse?.success && metaResponse.data
                    ? metaResponse.data
                    : null;

            if (overview) {
                setMetaData(overview);
                setLastUpdated(
                    metaResponse?.fetchedAt ||
                    overview.fetchedAt ||
                    new Date().toISOString()
                );
            }

            if (insightsResponse?.success) {
                setInsightsData(insightsResponse);
            }

            if (baseResponse) {
                setBaseData(baseResponse);
            }

            if (!overview && !baseResponse) {
                toast.push(
                    "Failed to load analytics. Please try again.",
                    "error"
                );
            } else if (showMessage) {
                toast.push("Analytics refreshed successfully.", "success");
            }
        } catch (error: any) {
            toast.push(
                error?.error || "Unable to load analytics.",
                "error"
            );
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }

    /* ----------------------------------------------------------------------
       INITIAL LOAD AND AUTOMATIC REFRESH
    ---------------------------------------------------------------------- */

    useEffect(() => {
        void loadAnalytics();

        const timer = window.setInterval(() => {
            void loadAnalytics();
        }, 5 * 60 * 1000);

        return () => window.clearInterval(timer);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* ----------------------------------------------------------------------
       AI INSIGHTS
    ---------------------------------------------------------------------- */

    async function getInsights() {
        setAiLoading(true);

        try {
            const response = await api.post<{
                insight: string;
                note?: string;
            }>("/agents/analytics/insight", {});

            setInsight(
                response.insight +
                (response.note ? `\n\n(${response.note})` : "")
            );
        } catch (error: any) {
            toast.push(
                error?.error || "Unable to generate AI insights.",
                "error"
            );
        } finally {
            setAiLoading(false);
        }
    }

    /* ----------------------------------------------------------------------
       DASHBOARD VALUES
    ---------------------------------------------------------------------- */

    const facebook = metaData?.facebook ?? null;
    const instagram = metaData?.instagram ?? null;

    const followers =
        metaData?.kpis?.followers ??
        baseData?.kpis?.followers ??
        null;

    const cards = [
        {
            label: "Total followers",
            value: followers,
            icon: "bi-people-fill",
            color: "#1d4ed8",
            soft: "rgba(29,78,216,.12)",
            note: "Facebook + Instagram",
        },
        {
            label: "Facebook views",
            value: facebook?.views ?? null,
            icon: "bi-facebook",
            color: "#1877f2",
            soft: "rgba(24,119,242,.12)",
            note: "Page media views",
        },
        {
            label: "Instagram daily reach",
            value: instagram?.reach ?? null,
            icon: "bi-instagram",
            color: "#c026d3",
            soft: "rgba(192,38,211,.12)",
            note: "Sum of daily reach values",
        },
        {
            label: "Instagram profile visits",
            value: instagram?.profileViews ?? null,
            icon: "bi-person-vcard",
            color: "#0891b2",
            soft: "rgba(8,145,178,.12)",
            note: "Meta total-value metric",
        },
    ];

    const dailyMetrics = getDailyMetrics(insightsData);

    const recentPosts: RecentPost[] =
        metaData?.recent?.length
            ? metaData.recent
            : (baseData?.recent ?? []).map((post) => ({
                id: post.id,
                content: post.content,
                metrics: post.metrics ?? {},
                platform: post.platforms?.join(", ") || "Social media",
                createdTime: "",
            }));

    if (loading) {
        return <Spinner />;
    }

    /* ----------------------------------------------------------------------
       RENDER
    ---------------------------------------------------------------------- */

    return (
        <>
            <style>{`
                .an-card {
                    padding: 1.5rem 1.75rem;
                }

                .an-header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 1rem;
                    flex-wrap: wrap;
                }

                .an-title {
                    display: flex;
                    align-items: center;
                    gap: .85rem;
                    min-width: 0;
                }

                .an-title h3 {
                    margin: 0;
                    font-size: 1.05rem;
                    line-height: 1.2;
                }

                .an-subtitle {
                    margin: .25rem 0 0;
                    font-size: .8rem;
                    color: var(--muted);
                }

                .an-title-icon {
                    width: 42px;
                    height: 42px;
                    border-radius: 12px;
                    flex: 0 0 auto;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 1.15rem;
                }

                .an-title-icon.insight {
                    background: rgba(124,58,237,.12);
                    color: #7c3aed;
                }

                .an-title-icon.recent {
                    background: rgba(8,145,178,.12);
                    color: #0891b2;
                }

                .an-title-icon.performance {
                    background: rgba(5,150,105,.12);
                    color: #059669;
                }

                .an-kpi {
                    border-top: 3px solid transparent;
                    display: flex;
                    align-items: center;
                    gap: .85rem;
                }

                .an-kpi-icon {
                    width: 46px;
                    height: 46px;
                    border-radius: 14px;
                    flex: 0 0 auto;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 1.2rem;
                }

                .an-kpi-body {
                    display: flex;
                    flex-direction: column;
                    min-width: 0;
                }

                .an-kpi-label {
                    font-size: .74rem;
                    text-transform: uppercase;
                    letter-spacing: .07em;
                    font-weight: 600;
                    color: var(--muted);
                    margin-bottom: .15rem;
                }

                .an-kpi-value {
                    font-size: 1.5rem;
                    font-weight: 700;
                    line-height: 1.2;
                    overflow-wrap: anywhere;
                }

                .an-kpi-note {
                    font-size: .72rem;
                    color: var(--muted);
                    margin-top: .2rem;
                }

                .an-btn {
                    display: inline-flex;
                    align-items: center;
                    gap: .45rem;
                    padding: .5rem .95rem;
                    border-radius: 10px;
                    font-size: .82rem;
                    font-weight: 600;
                    border: 1px solid #7c3aed;
                    background: #7c3aed;
                    color: #fff;
                    cursor: pointer;
                }

                .an-btn:disabled {
                    opacity: .65;
                    cursor: progress;
                }

                .an-refresh {
                    border-color: var(--line);
                    background: var(--surface, #fff);
                    color: var(--text, #1f2937);
                }

                .an-spin {
                    animation: an-spin .9s linear infinite;
                }

                @keyframes an-spin {
                    to { transform: rotate(360deg); }
                }

                .an-updated {
                    font-size: .75rem;
                    color: var(--muted);
                    margin-top: .5rem;
                }

                .an-insight-body {
                    margin-top: 1.1rem;
                    border-radius: 14px;
                    padding: 1.15rem 1.25rem;
                    background: linear-gradient(
                        135deg,
                        rgba(124,58,237,.08),
                        rgba(37,99,235,.05)
                    );
                    border: 1px solid rgba(124,58,237,.18);
                }

                .an-insight-text {
                    margin: 0;
                    white-space: pre-wrap;
                    font-family: inherit;
                    font-size: .9rem;
                    line-height: 1.65;
                    color: var(--text, #1f2937);
                }

                .an-insight-empty {
                    margin-top: 1.1rem;
                    display: flex;
                    align-items: center;
                    gap: .9rem;
                    border-radius: 14px;
                    padding: 1.1rem 1.25rem;
                    border: 1px dashed var(--line);
                    color: var(--muted);
                    font-size: .85rem;
                }

                .an-chart {
                    display: flex;
                    flex-direction: column;
                    gap: 1rem;
                    margin-top: 1.3rem;
                }

                .an-chart-row {
                    display: grid;
                    grid-template-columns: 65px minmax(0, 1fr);
                    gap: .8rem;
                    align-items: center;
                }

                .an-chart-date {
                    font-size: .76rem;
                    color: var(--muted);
                }

                .an-chart-bars {
                    display: flex;
                    flex-direction: column;
                    gap: .4rem;
                }

                .an-chart-track {
                    height: 9px;
                    background: var(--line);
                    border-radius: 99px;
                    overflow: hidden;
                }

                .an-chart-fill {
                    height: 100%;
                    border-radius: 99px;
                    min-width: 0;
                }

                .an-chart-facebook {
                    background: #1877f2;
                }

                .an-chart-instagram {
                    background: #c026d3;
                }

                .an-chart-legend {
                    display: flex;
                    gap: 1rem;
                    flex-wrap: wrap;
                    margin-top: 1rem;
                    font-size: .78rem;
                    color: var(--muted);
                }

                .an-legend-item {
                    display: inline-flex;
                    align-items: center;
                    gap: .4rem;
                }

                .an-legend-dot {
                    width: 9px;
                    height: 9px;
                    border-radius: 50%;
                }

                .an-posts {
                    display: flex;
                    flex-direction: column;
                    gap: .8rem;
                    margin-top: 1.1rem;
                }

                .an-post {
                    border: 1px solid var(--line);
                    border-radius: 12px;
                    padding: .9rem 1.05rem;
                }

                .an-post-content {
                    margin: 0 0 .7rem;
                    font-size: .88rem;
                    line-height: 1.55;
                    overflow-wrap: anywhere;
                }

                .an-post-footer {
                    display: flex;
                    align-items: center;
                    gap: .65rem;
                    flex-wrap: wrap;
                }

                .an-platform {
                    display: inline-flex;
                    align-items: center;
                    gap: .3rem;
                    font-size: .72rem;
                    padding: .16rem .5rem;
                    border-radius: 999px;
                    background: rgba(107,114,128,.1);
                    color: var(--muted);
                    font-weight: 600;
                    text-transform: capitalize;
                }

                .an-metric {
                    display: inline-flex;
                    align-items: center;
                    gap: .3rem;
                    font-size: .76rem;
                    font-weight: 600;
                    color: var(--muted);
                }

                .an-metric strong {
                    color: var(--text, #1f2937);
                }

                .an-empty {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: .5rem;
                    padding: 2.5rem 1rem;
                    text-align: center;
                    color: var(--muted);
                }

                .an-empty i {
                    font-size: 2rem;
                    opacity: .45;
                }

                .an-empty-title {
                    font-weight: 600;
                    color: var(--text, #1f2937);
                }

                .an-warning {
                    margin-top: 1rem;
                    padding: .8rem 1rem;
                    border-radius: 10px;
                    border: 1px solid rgba(217,119,6,.3);
                    background: rgba(217,119,6,.07);
                    color: var(--text, #1f2937);
                    font-size: .82rem;
                }

                @media (max-width: 640px) {
                    .an-card { padding: 1.25rem; }
                    .an-kpi-value { font-size: 1.3rem; }
                }
            `}</style>

            {/* HEADER AND REFRESH */}

            <div className="an-header mb-2">
                <div>
                    <h3>Social media analytics</h3>
                    <p className="an-subtitle">
                        Live performance from your connected Meta accounts.
                    </p>

                    {lastUpdated && (
                        <p className="an-updated">
                            Last updated: {new Date(lastUpdated).toLocaleString()}
                        </p>
                    )}
                </div>

                <button
                    type="button"
                    className="an-btn an-refresh"
                    onClick={() => void loadAnalytics(true)}
                    disabled={refreshing}
                >
                    <i
                        className={`bi ${refreshing
                                ? "bi-arrow-repeat an-spin"
                                : "bi-arrow-clockwise"
                            }`}
                    />
                    {refreshing ? "Refreshing..." : "Refresh"}
                </button>
            </div>

            {/* KPI CARDS */}

            <div className="grid cols-4">
                {cards.map((card) => (
                    <div
                        key={card.label}
                        className="card an-kpi"
                        style={{ borderTopColor: card.color }}
                    >
                        <span
                            className="an-kpi-icon"
                            style={{
                                background: card.soft,
                                color: card.color,
                            }}
                            aria-hidden="true"
                        >
                            <i className={`bi ${card.icon}`} />
                        </span>

                        <div className="an-kpi-body">
                            <span className="an-kpi-label">
                                {card.label}
                            </span>

                            <span
                                className="an-kpi-value"
                                style={{ color: card.color }}
                            >
                                {formatNumber(card.value)}
                            </span>

                            <span className="an-kpi-note">
                                {card.note}
                            </span>
                        </div>
                    </div>
                ))}
            </div>

            {/* CONNECTION / DATA WARNINGS */}

            {(!facebook || !instagram) && (
                <div className="an-warning">
                    <i className="bi bi-exclamation-triangle me-1" />
                    {facebook && !instagram
                        ? "Facebook data is available, but Instagram data is unavailable. Check your Instagram connection and permissions."
                        : !facebook && instagram
                            ? "Instagram data is available, but Facebook data is unavailable. Check your Facebook connection and permissions."
                            : "Meta overview data is unavailable. Check your Meta connection and backend logs."}
                </div>
            )}

            {insightsData?.reconnectRequired && (
                <div className="an-warning">
                    Your Meta access token may need to be reconnected.
                </div>
            )}

            {/* SEVEN-DAY PERFORMANCE */}

            <div className="card an-card mt-2">
                <div className="an-header">
                    <div className="an-title">
                        <span className="an-title-icon performance">
                            <i className="bi bi-bar-chart-line-fill" />
                        </span>

                        <div>
                            <h3>Seven-day performance</h3>
                            <p className="an-subtitle">
                                Daily Facebook views and Instagram reach.
                            </p>
                        </div>
                    </div>
                </div>

                {dailyMetrics.length === 0 ? (
                    <div className="an-empty">
                        <i className="bi bi-bar-chart" />
                        <div className="an-empty-title">
                            No daily insights available
                        </div>
                        <div className="small">
                            Daily performance data will appear when Meta returns it.
                        </div>
                    </div>
                ) : (
                    <>
                        {(() => {
                            const values = dailyMetrics.flatMap((item) => [
                                item.facebookViews ?? 0,
                                item.instagramReach ?? 0,
                            ]);

                            const maximum = Math.max(1, ...values);

                            return (
                                <div className="an-chart">
                                    {dailyMetrics.map((item) => (
                                        <div
                                            className="an-chart-row"
                                            key={item.date}
                                        >
                                            <span className="an-chart-date">
                                                {item.label}
                                            </span>

                                            <div className="an-chart-bars">
                                                {item.facebookViews !== null && (
                                                    <div
                                                        className="an-chart-track"
                                                        title={`Facebook views: ${item.facebookViews.toLocaleString()}`}
                                                    >
                                                        <div
                                                            className="an-chart-fill an-chart-facebook"
                                                            style={{
                                                                width: `${(item.facebookViews / maximum) * 100}%`,
                                                            }}
                                                        />
                                                    </div>
                                                )}

                                                {item.instagramReach !== null && (
                                                    <div
                                                        className="an-chart-track"
                                                        title={`Instagram reach: ${item.instagramReach.toLocaleString()}`}
                                                    >
                                                        <div
                                                            className="an-chart-fill an-chart-instagram"
                                                            style={{
                                                                width: `${(item.instagramReach / maximum) * 100}%`,
                                                            }}
                                                        />
                                                    </div>
                                                )}

                                                <small className="text-muted">
                                                    FB: {formatNumber(item.facebookViews)}
                                                    {" · "}
                                                    IG: {formatNumber(item.instagramReach)}
                                                </small>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            );
                        })()}

                        <div className="an-chart-legend">
                            <span className="an-legend-item">
                                <span
                                    className="an-legend-dot"
                                    style={{ background: "#1877f2" }}
                                />
                                Facebook views
                            </span>

                            <span className="an-legend-item">
                                <span
                                    className="an-legend-dot"
                                    style={{ background: "#c026d3" }}
                                />
                                Instagram reach
                            </span>
                        </div>

                        <p className="an-updated">
                            Instagram reach is summed from daily values.
                            It does not represent unique accounts across the entire period.
                        </p>
                    </>
                )}
            </div>

            {/* AI INSIGHTS */}

            <div className="card an-card mt-2">
                <div className="an-header">
                    <div className="an-title">
                        <span className="an-title-icon insight">
                            <i className="bi bi-stars" />
                        </span>

                        <div>
                            <h3>AI insights</h3>
                            <p className="an-subtitle">
                                Recommendations from your available analytics.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        className="an-btn"
                        onClick={getInsights}
                        disabled={aiLoading}
                    >
                        <i
                            className={`bi ${aiLoading
                                    ? "bi-arrow-repeat an-spin"
                                    : "bi-stars"
                                }`}
                        />
                        {aiLoading ? "Thinking..." : "Generate"}
                    </button>
                </div>

                {insight ? (
                    <div className="an-insight-body">
                        <pre className="an-insight-text">{insight}</pre>
                    </div>
                ) : (
                    <div className="an-insight-empty">
                        <i className="bi bi-lightbulb" />
                        <span>
                            Click <strong>Generate</strong> to receive AI-powered
                            recommendations from your current metrics.
                        </span>
                    </div>
                )}
            </div>

            {/* RECENT POSTS */}

            <div className="card an-card mt-2">
                <div className="an-header">
                    <div className="an-title">
                        <span className="an-title-icon recent">
                            <i className="bi bi-clock-history" />
                        </span>

                        <div>
                            <h3>Recent published posts</h3>
                            <p className="an-subtitle">
                                {recentPosts.length}{" "}
                                {recentPosts.length === 1 ? "post" : "posts"}
                                {" "}returned by the connected accounts.
                            </p>
                        </div>
                    </div>
                </div>

                {recentPosts.length === 0 ? (
                    <div className="an-empty">
                        <i className="bi bi-file-earmark-post" />

                        <div className="an-empty-title">
                            No posts returned
                        </div>

                        <div className="small">
                            Published posts will appear here when available.
                        </div>
                    </div>
                ) : (
                    <div className="an-posts">
                        {recentPosts.map((post) => (
                            <article
                                key={`${post.platform}-${post.id}`}
                                className="an-post"
                            >
                                <p className="an-post-content">
                                    {post.content || "No caption available."}
                                </p>

                                <div className="an-post-footer">
                                    <span className="an-platform">
                                        <i
                                            className={`bi ${post.platform.toLowerCase() === "facebook"
                                                    ? "bi-facebook"
                                                    : post.platform.toLowerCase() === "instagram"
                                                        ? "bi-instagram"
                                                        : "bi-globe"
                                                }`}
                                        />
                                        {post.platform}
                                    </span>

                                    {post.createdTime && (
                                        <span className="small text-muted">
                                            {new Date(
                                                post.createdTime
                                            ).toLocaleDateString()}
                                        </span>
                                    )}

                                    <span className="an-metric">
                                        <i className="bi bi-hand-thumbs-up-fill" />
                                        <strong>
                                            {formatNumber(post.metrics?.likes)}
                                        </strong>
                                    </span>

                                    <span className="an-metric">
                                        <i className="bi bi-chat-fill" />
                                        <strong>
                                            {formatNumber(post.metrics?.comments)}
                                        </strong>
                                    </span>

                                    {post.metrics?.shares !== undefined && (
                                        <span className="an-metric">
                                            <i className="bi bi-share-fill" />
                                            <strong>
                                                {formatNumber(post.metrics.shares)}
                                            </strong>
                                        </span>
                                    )}
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </>
    );
}
