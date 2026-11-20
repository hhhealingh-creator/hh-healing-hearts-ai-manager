import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Comment {
    id: string; author: string; message: string; platform: string;
    status: string; category: string | null; reply: string | null; assigned_to: string | null; created_at: string;
}

const ESCALATE_CATEGORIES = ["sensitive", "complaint", "medical", "donation", "beneficiary"];

export function Inbox() {
    const [comments, setComments] = useState<Comment[] | null>(null);
    const [filter, setFilter] = useState<"all" | "escalated" | "auto_replied" | "resolved" | "new">("all");
    const [busyId, setBusyId] = useState<string | null>(null);
    const toast = useToast();

    async function load() {
        try { setComments(await api.get<Comment[]>("/comments")); }
        catch (e: any) { toast.push(e.error, "error"); }
    }
    useEffect(() => { load(); }, []);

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
        <div className="card">
            <div className="card-header">
                <h3>Unified inbox</h3>
                <div className="row">
                    {(["all", "new", "escalated", "auto_replied", "resolved"] as const).map((f) => (
                        <button key={f} className={`btn-sm ${filter === f ? "btn-primary" : ""}`} onClick={() => setFilter(f)}>{f}</button>
                    ))}
                </div>
            </div>

            {filtered.length === 0 && <div className="empty">No comments in this view.</div>}

            {filtered.map((c) => {
                const isEscalated = ESCALATE_CATEGORIES.includes(c.category || "");
                return (
                    <div key={c.id} style={{ padding: ".9rem 0", borderBottom: "1px solid var(--line)" }}>
                        <div className="row">
                            <strong>{c.author}</strong>
                            <span className="pill gray">{c.platform}</span>
                            {c.category && <span className="tag">{c.category}</span>}
                            <span className={`pill ${isEscalated ? "red" : "green"}`}>{c.status}</span>
                            {c.assigned_to && <span className="muted small">→ {c.assigned_to}</span>}
                            <span className="spacer" />
                            <span className="muted small">{new Date(c.created_at).toLocaleString()}</span>
                        </div>
                        <p style={{ margin: ".4rem 0" }}>{c.message}</p>
                        {c.reply && <div className="card" style={{ padding: ".6rem .8rem", background: "var(--cream-100)" }}>
                            <div className="small muted">Reply</div>
                            <div>{c.reply}</div>
                        </div>}
                        <div className="row mt-1">
                            {c.status !== "resolved" && (
                                <>
                                    <button className="btn-sm" onClick={() => suggest(c)} disabled={busyId === c.id}>
                                        {busyId === c.id ? "…" : "✨ Suggest AI reply"}
                                    </button>
                                    <button className="btn-sm" onClick={() => resolve(c)}>Mark resolved</button>
                                </>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}