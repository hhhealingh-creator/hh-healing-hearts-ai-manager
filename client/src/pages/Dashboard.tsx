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

export function Dashboard() {
    const [data, setData] = useState<Overview | null>(null);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        api.get<Overview>("/analytics/overview").then(setData).catch((e) => setErr(e.error));
    }, []);

    if (err) return <div className="card pill red">{err}</div>;
    if (!data) return <Spinner />;

    // Add fallbacks in case the API returns null
    const k = data.kpis || { followers: 0, reach: 0, engagement: 0, impressions: 0, engagementRate: 0 };
    const accounts = data.accounts || [];
    const agents = data.agents || [];
    const postsByStatus = data.postsByStatus || {};
    const commentsByStatus = data.commentsByStatus || {};

    return (
        <>
            <div className="grid cols-4">
                <div className="card stat"><span className="label">Total followers</span><span className="value">{k.followers.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Reach</span><span className="value">{k.reach.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Engagement</span><span className="value">{k.engagement.toLocaleString()}</span></div>
                <div className="card stat"><span className="label">Engagement rate</span><span className="value">{k.engagementRate}%</span></div>
            </div>

            <div className="grid cols-2 mt-2">
                <div className="card">
                    <div className="card-header"><h3>Connected accounts</h3><Link to="/integrations" className="small">Manage →</Link></div>
                    {accounts.length === 0 && <div className="muted small" style={{ padding: "1rem 0" }}>No accounts connected.</div>}
                    {accounts.map((a) => (
                        <div key={a.id} className="row" style={{ padding: ".6rem 0", borderBottom: "1px solid var(--line)" }}>
                            <div style={{ width: 10, height: 10, borderRadius: "50%", background: a.status === "connected" ? "var(--forest-600)" : "var(--red)" }} />
                            <div>
                                <div style={{ fontWeight: 600 }}>{a.name}</div>
                                <div className="muted small">{a.handle} · {a.platform} · {a.followers.toLocaleString()} followers</div>
                            </div>
                            <div className="spacer" />
                            <span className={`pill ${a.status === "connected" ? "green" : "red"}`}>{a.status}</span>
                        </div>
                    ))}
                </div>

                <div className="card">
                    <div className="card-header"><h3>AI agents</h3><Link to="/agents" className="small">Manage →</Link></div>
                    {agents.length === 0 && <div className="muted small" style={{ padding: "1rem 0" }}>No AI agents configured.</div>}
                    {agents.map((a) => (
                        <div key={a.id} className="row" style={{ padding: ".6rem 0", borderBottom: "1px solid var(--line)" }}>
                            <div>
                                <div style={{ fontWeight: 600 }}>{a.name}</div>
                                <div className="muted small">Mode: {a.mode} · {a.tasks_today} today · {a.success_rate}% success</div>
                            </div>
                            <div className="spacer" />
                            <span className={`pill ${a.enabled ? "green" : "gray"}`}>{a.enabled ? "enabled" : "disabled"}</span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="card mt-2">
                <div className="card-header"><h3>Pipeline snapshot</h3></div>
                <div className="grid cols-2">
                    <div>
                        <div className="label small muted">Posts by status</div>
                        {Object.entries(postsByStatus).map(([k2, v]) => (
                            <div key={k2} className="row"><span className="pill gray">{k2}</span><span className="spacer" /><strong>{v}</strong></div>
                        ))}
                    </div>
                    <div>
                        <div className="label small muted">Comments by status</div>
                        {Object.entries(commentsByStatus).map(([k2, v]) => (
                            <div key={k2} className="row"><span className="pill gray">{k2}</span><span className="spacer" /><strong>{v}</strong></div>
                        ))}
                    </div>
                </div>
            </div>
        </>
    );
}