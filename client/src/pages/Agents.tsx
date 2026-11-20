import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Agent {
    id: string; name: string; description: string; enabled: boolean;
    mode: "auto" | "human_review"; tasks_today: number; success_rate: number; last_run_at: string | null;
}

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

    return (
        <div className="grid cols-2">
            {agents.map((a) => (
                <div key={a.id} className="card">
                    <div className="card-header">
                        <div>
                            <h3>{a.name}</h3>
                            <div className="muted small">
                                {a.tasks_today} tasks today · {a.success_rate}% success
                                {a.last_run_at && ` · last run ${new Date(a.last_run_at).toLocaleTimeString()}`}
                            </div>
                        </div>
                        <span className={`pill ${a.enabled ? "green" : "gray"}`}>{a.enabled ? "enabled" : "disabled"}</span>
                    </div>
                    <p className="small">{a.description}</p>
                    <div className="row">
                        <span className="tag">mode: {a.mode}</span>
                        <span className="spacer" />
                        {a.id === "publishing" && (
                            <button className="btn-sm btn-primary" onClick={() => run("publishing")} disabled={busy === "publishing" || !a.enabled}>
                                {busy === "publishing" ? "Running…" : "Run now"}
                            </button>
                        )}
                        {a.id === "engagement" && (
                            <button className="btn-sm btn-primary" onClick={() => run("engagement")} disabled={busy === "engagement" || !a.enabled}>
                                {busy === "engagement" ? "Running…" : "Run now"}
                            </button>
                        )}
                        <button className="btn-sm" onClick={() => toggle(a)} disabled={!isAdmin}>
                            {a.enabled ? "Disable" : "Enable"}
                        </button>
                    </div>
                </div>
            ))}
        </div>
    );
}