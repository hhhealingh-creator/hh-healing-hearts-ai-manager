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

export function Analytics() {
    const [data, setData] = useState<Overview | null>(null);
    const [insight, setInsight] = useState<string>("");
    const [loading, setLoading] = useState(false);
    const toast = useToast();

    useEffect(() => { api.get<Overview>("/analytics/overview").then(setData).catch((e) => toast.push(e.error, "error")); }, []);
    if (!data) return <Spinner />;

    async function getInsights() {
        setLoading(true);
        try {
            const r = await api.post<{ insight: string; note?: string }>("/agents/analytics/insight", {});
            setInsight(r.insight + (r.note ? `\n\n(${r.note})` : ""));
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setLoading(false); }
    }

    return (
        <>
            <div className="grid cols-4">
                <div className="card stat"><span className="label">Followers</span><span className="value">{data.kpis.followers.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Reach</span><span className="value">{data.kpis.reach.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Engagement</span><span className="value">{data.kpis.engagement.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Impressions</span><span className="value">{data.kpis.impressions.toLocaleString()}</span></div>
            </div>

            <div className="card mt-2">
                <div className="card-header">
                    <h3>AI insights</h3>
                    <button className="btn-sm btn-primary" onClick={getInsights} disabled={loading}>
                        {loading ? "Thinking…" : "✨ Generate"}
                    </button>
                </div>
                {insight ? <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>{insight}</pre>
                    : <div className="muted small">Click generate to receive AI-powered recommendations from your current metrics.</div>}
            </div>

            <div className="card mt-2">
                <div className="card-header"><h3>Recent published posts</h3></div>
                {data.recent.map((p) => (
                    <div key={p.id} style={{ padding: ".6rem 0", borderBottom: "1px solid var(--line)" }}>
                        <div>{p.content}</div>
                        <div className="row small muted mt-1">
                            {p.platforms.map((x) => <span key={x} className="tag">{x}</span>)}
                            <span>👍 {p.metrics?.likes ?? 0}</span>
                            <span>💬 {p.metrics?.comments ?? 0}</span>
                            <span>🔁 {p.metrics?.shares ?? 0}</span>
                            <span>👀 {p.metrics?.reach ?? 0}</span>
                        </div>
                    </div>
                ))}
            </div>
        </>
    );
}