import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Post {
    id: string; content: string; platforms: string[]; media_url: string | null;
    status: string; scheduled_for: string | null; published_at: string | null; created_at: string;
}

export function ContentStudio() {
    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [content, setContent] = useState("");
    const [platforms, setPlatforms] = useState<string[]>(["facebook"]);
    const [mediaUrl, setMediaUrl] = useState("");
    const [schedule, setSchedule] = useState("");
    const [theme, setTheme] = useState("");
    const [drafting, setDrafting] = useState(false);
    const toast = useToast();

    async function load() {
        setLoading(true);
        try { setPosts(await api.get<Post[]>("/posts")); }
        catch (e: any) { toast.push(e.error, "error"); }
        finally { setLoading(false); }
    }
    useEffect(() => { load(); }, []);

    async function createPost(e: FormEvent) {
        e.preventDefault();
        try {
            await api.post("/posts", {
                content, platforms,
                media_url: mediaUrl || null,
                status: schedule ? "scheduled" : "draft",
                scheduled_for: schedule ? new Date(schedule).toISOString() : null,
            });
            toast.push("Post saved");
            setContent(""); setMediaUrl(""); setSchedule(""); setTheme("");
            load();
        } catch (e: any) { toast.push(e.error, "error"); }
    }

    async function draftWithAI() {
        if (!theme.trim()) { toast.push("Enter a theme first", "error"); return; }
        setDrafting(true);
        try {
            const r = await api.post<{ content: string }>("/agents/content/draft", { theme });
            setContent(r.content);
            toast.push("AI draft ready");
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setDrafting(false); }
    }

    return (
        <div className="grid cols-2">
            <div className="card">
                <div className="card-header"><h3>Compose</h3></div>
                <form onSubmit={createPost}>
                    <div className="form-row">
                        <label>AI theme prompt (optional)</label>
                        <div className="row">
                            <input value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="e.g. volunteer appreciation week" />
                            <button type="button" className="btn-sm btn-primary" onClick={draftWithAI} disabled={drafting}>
                                {drafting ? "Drafting…" : "✨ Draft with AI"}
                            </button>
                        </div>
                    </div>
                    <div className="form-row">
                        <label>Caption</label>
                        <textarea rows={6} value={content} onChange={(e) => setContent(e.target.value)} required />
                    </div>
                    <div className="form-row">
                        <label>Platforms</label>
                        <div className="row">
                            {["facebook", "instagram"].map((p) => (
                                <label key={p} className="row" style={{ gap: ".35rem", fontWeight: 500 }}>
                                    <input type="checkbox" style={{ width: "auto" }}
                                        checked={platforms.includes(p)}
                                        onChange={(e) => setPlatforms((cur) => e.target.checked ? [...cur, p] : cur.filter((x) => x !== p))} />
                                    {p}
                                </label>
                            ))}
                        </div>
                    </div>
                    <div className="form-row">
                        <label>Media URL (Instagram requires an image)</label>
                        <input value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} placeholder="https://…" />
                    </div>
                    <div className="form-row">
                        <label>Schedule for (leave blank to save as draft)</label>
                        <input type="datetime-local" value={schedule} onChange={(e) => setSchedule(e.target.value)} />
                    </div>
                    <button className="btn-primary" disabled={!content.trim() || platforms.length === 0}>Save</button>
                </form>
            </div>

            <div className="card">
                <div className="card-header"><h3>Posts</h3></div>
                {loading ? <Spinner /> : posts.length === 0 ? <div className="empty">No posts yet.</div> : (
                    <table>
                        <thead><tr><th>Caption</th><th>Platforms</th><th>Status</th><th>When</th></tr></thead>
                        <tbody>
                            {posts.map((p) => (
                                <tr key={p.id}>
                                    <td style={{ maxWidth: 260 }}>{p.content.slice(0, 100)}{p.content.length > 100 ? "…" : ""}</td>
                                    <td>{p.platforms.map((x) => <span key={x} className="tag" style={{ marginRight: 4 }}>{x}</span>)}</td>
                                    <td><span className={`pill ${p.status === "published" ? "green" : p.status === "failed" ? "red" : "gray"}`}>{p.status}</span></td>
                                    <td className="muted small">
                                        {p.published_at ? `Published ${new Date(p.published_at).toLocaleString()}`
                                            : p.scheduled_for ? `Scheduled ${new Date(p.scheduled_for).toLocaleString()}`
                                                : new Date(p.created_at).toLocaleDateString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}