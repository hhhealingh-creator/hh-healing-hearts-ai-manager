import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Spinner } from "../components/Spinner";

interface Post { id: string; content: string; platforms: string[]; status: string; scheduled_for: string | null; published_at: string | null; }

export function Calendar() {
    const [posts, setPosts] = useState<Post[] | null>(null);

    useEffect(() => { api.get<Post[]>("/posts").then(setPosts).catch(() => setPosts([])); }, []);
    if (!posts) return <Spinner />;

    const dated = posts.filter((p) => p.scheduled_for || p.published_at);
    const byDate = dated.reduce<Record<string, Post[]>>((acc, p) => {
        const d = new Date(p.scheduled_for || p.published_at!).toISOString().slice(0, 10);
        (acc[d] ||= []).push(p);
        return acc;
    }, {});
    const sortedDates = Object.keys(byDate).sort();

    return (
        <div className="card">
            <div className="card-header">
                <h3>Scheduled & published</h3>
                <span className="muted small">{dated.length} entries</span>
            </div>
            {sortedDates.length === 0 && <div className="empty">Nothing scheduled yet.</div>}
            {sortedDates.map((d) => (
                <div key={d} style={{ padding: ".75rem 0", borderBottom: "1px solid var(--line)" }}>
                    <div className="small muted" style={{ textTransform: "uppercase", letterSpacing: ".06em" }}>
                        {new Date(d).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
                    </div>
                    {byDate[d].map((p) => (
                        <div key={p.id} className="row" style={{ padding: ".4rem 0" }}>
                            <span className={`pill ${p.status === "published" ? "green" : "gray"}`}>{p.status}</span>
                            <span style={{ flex: 1 }}>{p.content.slice(0, 120)}</span>
                            {p.platforms.map((x) => <span key={x} className="tag">{x}</span>)}
                        </div>
                    ))}
                </div>
            ))}
        </div>
    );
}