import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Status {
    meta: { connected: boolean; facebook: { connected: boolean; pageId?: string }; instagram: { connected: boolean; businessId?: string } };
    ai: { configured: boolean; model: string | null };
}

interface Account {
    id: string; platform: string; name: string; handle: string;
    status: string; followers: number; publishing_enabled: boolean; last_synced_at: string | null;
}

export function Integrations() {
    const [status, setStatus] = useState<Status | null>(null);
    const [accounts, setAccounts] = useState<Account[] | null>(null);
    const [insights, setInsights] = useState<any>(null);
    const [busy, setBusy] = useState(false);
    const toast = useToast();

    async function load() {
        try {
            const [s, a] = await Promise.all([
                api.get<Status>("/integrations/status"),
                api.get<Account[]>("/accounts"),
            ]);
            setStatus(s); setAccounts(a);
        } catch (e: any) { toast.push(e.error, "error"); }
    }
    useEffect(() => { load(); }, []);

    if (!status || !accounts) return <Spinner />;

    async function togglePublish(a: Account) {
        try {
            await api.patch(`/accounts/${a.id}`, { publishing_enabled: !a.publishing_enabled });
            toast.push(`${a.handle} publishing ${!a.publishing_enabled ? "enabled" : "disabled"}`);
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
    }

    async function fetchInsights() {
        setBusy(true);
        try {
            setInsights(await api.get("/integrations/meta/insights"));
            toast.push("Insights loaded");
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setBusy(false); }
    }

    return (
        <>
            <div className="grid cols-2">
                <div className="card">
                    <div className="card-header"><h3>Meta (Facebook & Instagram)</h3>
                        <span className={`pill ${status.meta.connected ? "green" : "red"}`}>
                            {status.meta.connected ? "connected" : "not configured"}
                        </span>
                    </div>
                    <div className="small muted">Configure in <code>.env</code>:</div>
                    <ul className="small">
                        <li>Facebook Page: {status.meta.facebook.connected ? "✓ connected" : "✗"} {status.meta.facebook.pageId ? `(${status.meta.facebook.pageId})` : ""}</li>
                        <li>Instagram Business: {status.meta.instagram.connected ? "✓ connected" : "✗"} {status.meta.instagram.businessId ? `(${status.meta.instagram.businessId})` : ""}</li>
                    </ul>
                    <button className="btn-sm" onClick={fetchInsights} disabled={busy || !status.meta.connected}>
                        {busy ? "Loading…" : "Pull live insights"}
                    </button>
                    {insights && <pre className="small" style={{ marginTop: "1rem", maxHeight: 220, overflow: "auto" }}>{JSON.stringify(insights, null, 2)}</pre>}
                </div>

                <div className="card">
                    <div className="card-header"><h3>LLM / Model provider</h3>
                        <span className={`pill ${status.ai.configured ? "green" : "red"}`}>
                            {status.ai.configured ? "configured" : "not configured"}
                        </span>
                    </div>
                    <div className="small muted">
                        {status.ai.configured
                            ? `Model: ${status.ai.model}`
                            : "Set AI_API_BASE_URL, AI_API_KEY and AI_MODEL in .env to enable AI features."}
                    </div>
                </div>
            </div>

            <div className="card mt-2">
                <div className="card-header"><h3>Accounts</h3></div>
                <table>
                    <thead><tr><th>Account</th><th>Platform</th><th>Followers</th><th>Status</th><th>Publishing</th><th>Last synced</th></tr></thead>
                    <tbody>
                        {accounts.map((a) => (
                            <tr key={a.id}>
                                <td><strong>{a.name}</strong><div className="muted small">{a.handle}</div></td>
                                <td><span className="tag">{a.platform}</span></td>
                                <td>{a.followers.toLocaleString()}</td>
                                <td><span className={`pill ${a.status === "connected" ? "green" : "red"}`}>{a.status}</span></td>
                                <td>
                                    <button className="btn-sm" onClick={() => togglePublish(a)}>
                                        {a.publishing_enabled ? "Disable" : "Enable"}
                                    </button>
                                </td>
                                <td className="muted small">
                                    {a.last_synced_at ? new Date(a.last_synced_at).toLocaleString() : "—"}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
}