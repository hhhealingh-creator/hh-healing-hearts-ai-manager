import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Settings {
    id: number; org_name: string; timezone: string; auto_publish: boolean; auto_reply: boolean;
    quiet_hours_start: string; quiet_hours_end: string; escalation_email: string;
    emergency_stop: boolean; credentials: Record<string, string>;
}

export function SettingsPage() {
    const [s, setS] = useState<Settings | null>(null);
    const [activity, setActivity] = useState<any[]>([]);
    const [busy, setBusy] = useState(false);
    const { user } = useAuth();
    const toast = useToast();
    const isAdmin = user?.role === "admin";

    async function load() {
        try {
            const [st, act] = await Promise.all([
                api.get<Settings>("/settings"),
                api.get<any[]>("/activity?limit=25"),
            ]);
            setS(st); setActivity(act);
        } catch (e: any) { toast.push(e.error, "error"); }
    }
    useEffect(() => { load(); }, []);

    if (!s) return <Spinner />;

    function patch<K extends keyof Settings>(k: K, v: Settings[K]) {
        setS({ ...s!, [k]: v });
    }

    async function save(e: FormEvent) {
        e.preventDefault();
        setBusy(true);
        try {
            await api.patch("/settings", {
                org_name: s!.org_name, timezone: s!.timezone,
                auto_publish: s!.auto_publish, auto_reply: s!.auto_reply,
                quiet_hours_start: s!.quiet_hours_start, quiet_hours_end: s!.quiet_hours_end,
                escalation_email: s!.escalation_email,
            });
            toast.push("Settings saved");
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setBusy(false); }
    }

    async function toggleStop() {
        try {
            await api.patch("/settings", { emergency_stop: !s!.emergency_stop });
            toast.push(s!.emergency_stop ? "Emergency stop released" : "Emergency stop engaged", s!.emergency_stop ? "success" : "error");
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
    }

    return (
        <div className="grid cols-2">
            <div>
                <div className="card" style={s.emergency_stop ? { borderColor: "var(--red)" } : undefined}>
                    <div className="card-header">
                        <h3>Emergency stop</h3>
                        <span className={`pill ${s.emergency_stop ? "red" : "green"}`}>{s.emergency_stop ? "ENGAGED" : "normal"}</span>
                    </div>
                    <p className="small">
                        When engaged, the publishing and engagement agents are halted and routine auto-replies stop.
                        Escalations continue to be routed to a human.
                    </p>
                    <button className={s.emergency_stop ? "btn-primary" : "btn-danger"} onClick={toggleStop} disabled={!isAdmin}>
                        {s.emergency_stop ? "Release emergency stop" : "Engage emergency stop"}
                    </button>
                    {!isAdmin && <div className="muted small mt-1">Admin only.</div>}
                </div>

                <form className="card mt-2" onSubmit={save}>
                    <div className="card-header"><h3>Organization</h3></div>
                    <div className="form-row"><label>Organization name</label>
                        <input value={s.org_name} onChange={(e) => patch("org_name", e.target.value)} disabled={!isAdmin} />
                    </div>
                    <div className="form-row"><label>Timezone</label>
                        <input value={s.timezone} onChange={(e) => patch("timezone", e.target.value)} disabled={!isAdmin} />
                    </div>
                    <div className="form-row"><label>Escalation email</label>
                        <input type="email" value={s.escalation_email} onChange={(e) => patch("escalation_email", e.target.value)} disabled={!isAdmin} />
                    </div>
                    <div className="form-row"><label>Quiet hours start</label>
                        <input value={s.quiet_hours_start} onChange={(e) => patch("quiet_hours_start", e.target.value)} disabled={!isAdmin} />
                    </div>
                    <div className="form-row"><label>Quiet hours end</label>
                        <input value={s.quiet_hours_end} onChange={(e) => patch("quiet_hours_end", e.target.value)} disabled={!isAdmin} />
                    </div>
                    <div className="row">
                        <label className="row" style={{ gap: ".35rem" }}>
                            <input type="checkbox" style={{ width: "auto" }} checked={s.auto_publish}
                                onChange={(e) => patch("auto_publish", e.target.checked)} disabled={!isAdmin} />
                            Auto-publish
                        </label>
                        <label className="row" style={{ gap: ".35rem" }}>
                            <input type="checkbox" style={{ width: "auto" }} checked={s.auto_reply}
                                onChange={(e) => patch("auto_reply", e.target.checked)} disabled={!isAdmin} />
                            Auto-reply routine comments
                        </label>
                    </div>
                    <button className="btn-primary mt-2" disabled={!isAdmin || busy}>{busy ? "Saving…" : "Save settings"}</button>
                </form>
            </div>

            <div className="card">
                <div className="card-header"><h3>Activity log</h3><span className="muted small">Latest 25</span></div>
                <table>
                    <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
                    <tbody>
                        {activity.map((a) => (
                            <tr key={a.id}>
                                <td className="small muted">{new Date(a.at).toLocaleString()}</td>
                                <td>{a.actor}<div className="small muted">{a.role}</div></td>
                                <td>{a.action}</td>
                                <td><span className="tag">{a.target}</span></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}