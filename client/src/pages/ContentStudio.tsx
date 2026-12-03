import {
    ChangeEvent,
    FormEvent,
    useEffect,
    useRef,
    useState,
    type CSSProperties,
} from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { MediaPicker } from "../components/MediaPicker";

interface Post {
    id: string; content: string; platforms: string[]; media_url: string | null;
    status: string; scheduled_for: string | null; published_at: string | null; created_at: string;
}

interface DraftResponse {
    content: string;
    media_url?: string | null;
    note?: string;
}

/* ------------------------------------------------------------------ */
/*  Shared presentational helpers — kept in sync with Dashboard.tsx   */
/* ------------------------------------------------------------------ */

const STATUS_COLORS: Record<string, { color: string; soft: string }> = {
    published: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    connected: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    scheduled: { color: "#2563eb", soft: "rgba(37,99,235,.12)" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    paused: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    draft: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    disabled: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    failed: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
};

const DEFAULT_STATUS = { color: "#6b7280", soft: "rgba(107,114,128,.14)" };
const statusColor = (s: string) => STATUS_COLORS[(s || "").toLowerCase()] ?? DEFAULT_STATUS;

const PLATFORM_META: Record<string, { icon: string; color: string; soft: string; label: string }> = {
    facebook: { icon: "bi-facebook", color: "#1877f2", soft: "rgba(24,119,242,.12)", label: "Facebook" },
    instagram: { icon: "bi-instagram", color: "#e1306c", soft: "rgba(225,48,108,.12)", label: "Instagram" },
};

const platformMeta = (p: string) =>
    PLATFORM_META[(p || "").toLowerCase()] ?? {
        icon: "bi-share-fill", color: "#6b7280", soft: "rgba(107,114,128,.14)", label: p,
    };

function IconBadge({ icon, color, soft, size = 40 }: { icon: string; color: string; soft: string; size?: number }) {
    return (
        <span
            aria-hidden="true"
            style={{
                width: size, height: size, borderRadius: Math.round(size * 0.3),
                background: soft, color,
                display: "inline-flex", alignItems: "center", justifyContent: "center",
                fontSize: size * 0.46, flex: "0 0 auto",
            }}
        >
            <i className={`bi ${icon}`} />
        </span>
    );
}

function StatusPill({ status }: { status: string }) {
    const c = statusColor(status);
    return (
        <span className="pill" style={{
            color: c.color, background: c.soft, border: `1px solid ${c.color}33`,
            fontWeight: 600, display: "inline-flex", alignItems: "center", gap: ".3rem",
        }}>
            <i className="bi bi-circle-fill" style={{ fontSize: ".45rem" }} aria-hidden="true" />
            {status}
        </span>
    );
}

function CardTitle({ icon, color, soft, children }: { icon: string; color: string; soft: string; children: React.ReactNode }) {
    return (
        <h3 style={{ display: "flex", alignItems: "center", gap: ".55rem", margin: 0 }}>
            <IconBadge icon={icon} color={color} soft={soft} size={28} />
            {children}
        </h3>
    );
}

function PlatformToggle({ platform, active, onToggle }: { platform: string; active: boolean; onToggle: () => void }) {
    const m = platformMeta(platform);
    return (
        <button
            type="button"
            onClick={onToggle}
            aria-pressed={active}
            style={{
                display: "inline-flex", alignItems: "center", gap: ".4rem",
                padding: ".45rem .85rem", borderRadius: 999,
                border: `1px solid ${active ? m.color : "var(--line)"}`,
                background: active ? m.soft : "transparent",
                color: active ? m.color : "inherit",
                fontWeight: 600, fontSize: ".85rem", cursor: "pointer",
                transition: "all .15s",
            }}
        >
            <i className={`bi ${m.icon}`} />
            {m.label}
        </button>
    );
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function ContentStudio() {
    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [content, setContent] = useState("");
    const [platforms, setPlatforms] = useState<string[]>(["facebook"]);
    const [mediaUrl, setMediaUrl] = useState("");
    const [pickerOpen, setPickerOpen] = useState(false);
    const [schedule, setSchedule] = useState("");
    const [theme, setTheme] = useState("");
    const [drafting, setDrafting] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [generatingImage, setGeneratingImage] = useState(false);
    const [imageGenConfigured, setImageGenConfigured] = useState(true);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const toast = useToast();

    async function load() {
        setLoading(true);
        try { setPosts(await api.get<Post[]>("/posts")); }
        catch (e: any) { toast.push(e.error, "error"); }
        finally { setLoading(false); }
    }
    useEffect(() => { load(); }, []);

    // Hide "AI image" if the backend says it's not configured.
    useEffect(() => {
        api.get<{ ai: { image_configured: boolean } }>("/integrations/status")
            .then((s) => setImageGenConfigured(Boolean(s.ai?.image_configured)))
            .catch(() => { /* non-fatal */ });
    }, []);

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
            const r = await api.post<DraftResponse>("/agents/content/draft", {
                theme, platforms, with_image: !mediaUrl,
            });
            setContent(r.content);
            if (r.media_url) {
                setMediaUrl(r.media_url);
                toast.push("AI draft + image ready");
            } else {
                toast.push(r.note ? `AI draft ready — ${r.note}` : "AI draft ready");
            }
        } catch (e: any) { toast.push(e.error, "error"); }
        finally { setDrafting(false); }
    }

    async function onFileSelected(e: ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        e.target.value = ""; // allow re-selecting the same file
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            toast.push("Only images are supported", "error"); return;
        }
        if (file.size > 8 * 1024 * 1024) {
            toast.push("Image must be under 8 MB", "error"); return;
        }

        setUploading(true);
        try {
            const fd = new FormData();
            fd.append("file", file);
            const r = await api.upload<{ url: string }>("/media/upload", fd);
            setMediaUrl(r.url);
            toast.push("Image uploaded");
        } catch (e: any) {
            toast.push(e.error || "Upload failed", "error");
        } finally {
            setUploading(false);
        }
    }

    async function generateImageAI() {
        const prompt = theme.trim() || content.trim().slice(0, 300);
        if (!prompt) {
            toast.push("Add a theme or caption first so AI knows what to draw", "error");
            return;
        }
        setGeneratingImage(true);
        try {
            const r = await api.post<{ media_url: string }>("/agents/content/image", {
                theme: theme.trim() || undefined,
                prompt: theme.trim() ? undefined : prompt,
                platforms,
            });
            setMediaUrl(r.media_url);
            toast.push("AI image ready");
        } catch (e: any) {
            toast.push(e.error || "Image generation failed", "error");
        } finally {
            setGeneratingImage(false);
        }
    }

    const busyImage = uploading || generatingImage;
    const instagramTooLong = platforms.includes("instagram") && content.length > 2200;

    return (
        <>
            <div className="grid cols-2">
                {/* Compose -------------------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle icon="bi-pencil-square" color="#1d4ed8" soft="rgba(29,78,216,.12)">
                            Compose
                        </CardTitle>
                    </div>

                    <form onSubmit={createPost}>
                        {/* AI theme prompt */}
                        <div style={aiThemeBox}>
                            <div style={{ display: "flex", alignItems: "center", gap: ".6rem", marginBottom: ".7rem" }}>
                                <IconBadge icon="bi-stars" color="#7c3aed" soft="rgba(124,58,237,.12)" size={32} />
                                <div>
                                    <div style={{ fontWeight: 600, fontSize: ".9rem" }}>AI theme prompt</div>
                                    <div className="muted small">Draft a caption and pick a matching image</div>
                                </div>
                            </div>
                            <div className="row" style={{ gap: ".5rem" }}>
                                <input
                                    value={theme}
                                    onChange={(e) => setTheme(e.target.value)}
                                    placeholder="e.g. volunteer appreciation week"
                                    style={{ flex: 1 }}
                                />
                                <button
                                    type="button"
                                    className="btn-sm btn-primary"
                                    onClick={draftWithAI}
                                    disabled={drafting}
                                    style={{ display: "inline-flex", alignItems: "center", gap: ".35rem", whiteSpace: "nowrap" }}
                                >
                                    <i className={`bi ${drafting ? "bi-hourglass-split" : "bi-magic"}`} />
                                    {drafting ? "Drafting…" : "Draft"}
                                </button>
                            </div>
                        </div>

                        {/* Caption */}
                        <div className="form-row">
                            <label>Caption</label>
                            <textarea rows={6} value={content} onChange={(e) => setContent(e.target.value)} required />
                            <div style={{ display: "flex", justifyContent: "space-between", marginTop: ".25rem" }}>
                                {instagramTooLong ? (
                                    <span className="small" style={{ color: "#dc2626" }}>
                                        <i className="bi bi-exclamation-triangle" style={{ marginRight: ".3rem" }} />
                                        Instagram limit is 2,200 characters
                                    </span>
                                ) : (
                                    <span />
                                )}
                                <span className="muted small">{content.length} characters</span>
                            </div>
                        </div>

                        {/* Platforms */}
                        <div className="form-row">
                            <label>Platforms</label>
                            <div className="row" style={{ flexWrap: "wrap", gap: ".5rem" }}>
                                {["facebook", "instagram"].map((p) => (
                                    <PlatformToggle
                                        key={p}
                                        platform={p}
                                        active={platforms.includes(p)}
                                        onToggle={() =>
                                            setPlatforms((cur) =>
                                                cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]
                                            )
                                        }
                                    />
                                ))}
                            </div>
                        </div>

                        {/* Image ------------------------------------------------- */}
                        <div className="form-row">
                            <label>
                                Image{" "}
                                <span className="muted small" style={{ fontWeight: 400 }}>
                                    (Instagram requires one)
                                </span>
                            </label>

                            {/* Hidden input shared by all upload paths */}
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/gif"
                                style={{ display: "none" }}
                                onChange={onFileSelected}
                            />

                            {mediaUrl ? (
                                <div className="row" style={{ gap: ".85rem", alignItems: "center", flexWrap: "wrap" }}>
                                    <img
                                        src={mediaUrl}
                                        alt="Selected media"
                                        style={{
                                            width: 96, height: 96, objectFit: "cover",
                                            borderRadius: 10, border: "1px solid var(--line)",
                                        }}
                                    />
                                    <div className="row" style={{ gap: ".4rem", flexWrap: "wrap" }}>
                                        <button type="button" className="btn-sm" onClick={() => setPickerOpen(true)} disabled={busyImage}>
                                            <i className="bi bi-images" style={{ marginRight: ".3rem" }} /> Library
                                        </button>
                                        <button type="button" className="btn-sm" onClick={() => fileInputRef.current?.click()} disabled={busyImage}>
                                            <i className={`bi ${uploading ? "bi-hourglass-split" : "bi-upload"}`} style={{ marginRight: ".3rem" }} />
                                            {uploading ? "Uploading…" : "Upload"}
                                        </button>
                                        {imageGenConfigured && (
                                            <button type="button" className="btn-sm" onClick={generateImageAI} disabled={busyImage}>
                                                <i className={`bi ${generatingImage ? "bi-hourglass-split" : "bi-stars"}`} style={{ marginRight: ".3rem" }} />
                                                {generatingImage ? "Generating…" : "AI regenerate"}
                                            </button>
                                        )}
                                        <button type="button" className="btn-sm" onClick={() => setMediaUrl("")} disabled={busyImage}>
                                            <i className="bi bi-x-lg" style={{ marginRight: ".3rem" }} /> Remove
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div className="row" style={{ gap: ".5rem", flexWrap: "wrap", alignItems: "center" }}>
                                    <button type="button" className="btn-sm" onClick={() => setPickerOpen(true)} disabled={busyImage}>
                                        <i className="bi bi-images" style={{ marginRight: ".3rem" }} /> From library
                                    </button>
                                    <button type="button" className="btn-sm" onClick={() => fileInputRef.current?.click()} disabled={busyImage}>
                                        <i className={`bi ${uploading ? "bi-hourglass-split" : "bi-upload"}`} style={{ marginRight: ".3rem" }} />
                                        {uploading ? "Uploading…" : "Upload from device"}
                                    </button>
                                    {imageGenConfigured && (
                                        <button type="button" className="btn-sm" onClick={generateImageAI} disabled={busyImage}>
                                            <i className={`bi ${generatingImage ? "bi-hourglass-split" : "bi-stars"}`} style={{ marginRight: ".3rem" }} />
                                            {generatingImage ? "Generating…" : "AI generate"}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Schedule */}
                        <div className="form-row">
                            <label>Schedule</label>
                            <input
                                type="datetime-local"
                                value={schedule}
                                onChange={(e) => setSchedule(e.target.value)}
                            />
                            <div className="muted small" style={{ marginTop: ".25rem" }}>
                                Leave blank to save as draft
                            </div>
                        </div>

                        <button
                            className="btn-primary"
                            disabled={!content.trim() || platforms.length === 0 || instagramTooLong || busyImage}
                            style={{ display: "inline-flex", alignItems: "center", gap: ".35rem" }}
                        >
                            <i className="bi bi-check2-circle" />
                            Save post
                        </button>
                    </form>
                </div>

                {/* Preview -------------------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle icon="bi-eye" color="#0891b2" soft="rgba(8,145,178,.12)">
                            Preview
                        </CardTitle>
                    </div>
                    <PostPreview platforms={platforms} content={content} mediaUrl={mediaUrl} />
                </div>
            </div>

            {/* Posts -------------------------------------------------------- */}
            <div className="card mt-2">
                <div className="card-header">
                    <CardTitle icon="bi-file-earmark-post" color="#db2777" soft="rgba(219,39,119,.12)">
                        Posts
                    </CardTitle>
                    <span className="small muted">{posts.length} total</span>
                </div>

                {loading ? (
                    <Spinner />
                ) : posts.length === 0 ? (
                    <div className="muted small" style={{ padding: "1.25rem 0" }}>No posts yet.</div>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table>
                            <thead>
                                <tr>
                                    <th>Caption</th>
                                    <th>Platforms</th>
                                    <th>Status</th>
                                    <th>When</th>
                                </tr>
                            </thead>
                            <tbody>
                                {posts.map((p) => (
                                    <tr key={p.id}>
                                        <td style={{ maxWidth: 320 }}>
                                            <div className="row" style={{ gap: ".6rem", alignItems: "center" }}>
                                                {p.media_url && (
                                                    <img
                                                        src={p.media_url}
                                                        alt=""
                                                        style={{
                                                            width: 36, height: 36, objectFit: "cover",
                                                            borderRadius: 6, flexShrink: 0,
                                                        }}
                                                    />
                                                )}
                                                <span>
                                                    {p.content.slice(0, 80)}
                                                    {p.content.length > 80 ? "…" : ""}
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="row" style={{ gap: ".3rem", flexWrap: "wrap" }}>
                                                {p.platforms.map((x) => {
                                                    const m = platformMeta(x);
                                                    return (
                                                        <span
                                                            key={x}
                                                            className="tag"
                                                            style={{
                                                                color: m.color, background: m.soft,
                                                                border: `1px solid ${m.color}33`,
                                                                display: "inline-flex", alignItems: "center", gap: ".25rem",
                                                            }}
                                                        >
                                                            <i className={`bi ${m.icon}`} />
                                                            {m.label}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                        </td>
                                        <td><StatusPill status={p.status} /></td>
                                        <td className="muted small">
                                            {p.published_at ? (
                                                <span>
                                                    <i className="bi bi-check-circle" style={{ color: "#059669", marginRight: ".3rem" }} />
                                                    Published {new Date(p.published_at).toLocaleString()}
                                                </span>
                                            ) : p.scheduled_for ? (
                                                <span>
                                                    <i className="bi bi-clock" style={{ color: "#2563eb", marginRight: ".3rem" }} />
                                                    Scheduled {new Date(p.scheduled_for).toLocaleString()}
                                                </span>
                                            ) : (
                                                <span>
                                                    <i className="bi bi-pencil" style={{ marginRight: ".3rem" }} />
                                                    Created {new Date(p.created_at).toLocaleDateString()}
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {pickerOpen && (
                <MediaPicker
                    value={mediaUrl}
                    onSelect={setMediaUrl}
                    onClose={() => setPickerOpen(false)}
                />
            )}
        </>
    );
}

/* ------------------------------------------------------------------ */
/*  Preview                                                            */
/* ------------------------------------------------------------------ */

function PostPreview({ platforms, content, mediaUrl }: { platforms: string[]; content: string; mediaUrl: string }) {
    const [tab, setTab] = useState<string>(platforms[0] ?? "facebook");

    useEffect(() => {
        if (!platforms.includes(tab)) setTab(platforms[0] ?? "facebook");
    }, [platforms, tab]);

    if (platforms.length === 0) {
        return (
            <div className="muted small" style={{ padding: "1.25rem 0" }}>
                Select a platform to see a preview.
            </div>
        );
    }
    const active = platforms.includes(tab) ? tab : platforms[0];

    return (
        <div>
            {platforms.length > 1 && (
                <div className="row" style={{ gap: ".5rem", marginBottom: ".85rem", flexWrap: "wrap" }}>
                    {platforms.map((p) => {
                        const m = platformMeta(p);
                        const isActive = p === active;
                        return (
                            <button
                                key={p}
                                type="button"
                                onClick={() => setTab(p)}
                                style={{
                                    display: "inline-flex", alignItems: "center", gap: ".35rem",
                                    padding: ".35rem .75rem", borderRadius: 999,
                                    border: `1px solid ${isActive ? m.color : "var(--line)"}`,
                                    background: isActive ? m.soft : "transparent",
                                    color: isActive ? m.color : "inherit",
                                    fontWeight: 600, fontSize: ".8rem", cursor: "pointer",
                                    transition: "all .15s",
                                }}
                            >
                                <i className={`bi ${m.icon}`} />
                                {m.label}
                            </button>
                        );
                    })}
                </div>
            )}
            {active === "instagram"
                ? <InstagramPreview content={content} mediaUrl={mediaUrl} />
                : <FacebookPreview content={content} mediaUrl={mediaUrl} />}
        </div>
    );
}

function FacebookPreview({ content, mediaUrl }: { content: string; mediaUrl: string }) {
    return (
        <div style={previewFrame}>
            <div style={previewHeader}>
                <div style={avatarFb}>Y</div>
                <div>
                    <div style={{ fontWeight: 600, fontSize: ".85rem" }}>Your Page</div>
                    <div className="muted small">Just now · 🌐</div>
                </div>
            </div>
            {content
                ? <p style={captionText}>{content}</p>
                : <p className="muted small" style={{ margin: ".25rem .75rem .75rem" }}>Your caption will appear here…</p>}
            {mediaUrl && <img src={mediaUrl} alt="" style={fbImage} />}
            <div style={fbActionBar}>
                <span><i className="bi bi-hand-thumbs-up" style={{ marginRight: ".3rem" }} />Like</span>
                <span><i className="bi bi-chat" style={{ marginRight: ".3rem" }} />Comment</span>
                <span><i className="bi bi-share" style={{ marginRight: ".3rem" }} />Share</span>
            </div>
        </div>
    );
}

function InstagramPreview({ content, mediaUrl }: { content: string; mediaUrl: string }) {
    return (
        <div style={previewFrame}>
            <div style={previewHeader}>
                <div style={avatarIg}>Y</div>
                <div style={{ fontWeight: 600, fontSize: ".85rem" }}>yourpage</div>
            </div>
            {mediaUrl ? (
                <img
                    src={mediaUrl}
                    alt=""
                    style={{ ...fbImage, aspectRatio: "1 / 1", objectFit: "cover" }}
                />
            ) : (
                <div style={missingImage}>
                    <i className="bi bi-image" style={{ fontSize: "1.5rem", marginBottom: ".35rem" }} />
                    <span>Instagram requires an image</span>
                </div>
            )}
            <div style={igActionBar}>
                <i className="bi bi-heart" />
                <i className="bi bi-chat" />
                <i className="bi bi-send" />
                <span style={{ flex: 1 }} />
                <i className="bi bi-bookmark" />
            </div>
            <div style={{ padding: ".25rem .75rem .75rem", fontSize: ".85rem" }}>
                {content ? (
                    <>
                        <strong>yourpage</strong>{" "}
                        <span style={{ whiteSpace: "pre-wrap" }}>{content}</span>
                    </>
                ) : (
                    <span className="muted small">Caption…</span>
                )}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/*  Styles                                                             */
/* ------------------------------------------------------------------ */

const aiThemeBox: CSSProperties = {
    background: "rgba(124,58,237,.06)",
    border: "1px solid rgba(124,58,237,.18)",
    borderRadius: 12,
    padding: ".85rem .95rem",
    marginBottom: "1.25rem",
};

const previewFrame: CSSProperties = {
    border: "1px solid var(--line)",
    borderRadius: 12,
    background: "var(--surface, #fff)",
    overflow: "hidden",
    boxShadow: "0 1px 2px rgba(0,0,0,.04)",
};
const previewHeader: CSSProperties = {
    display: "flex", alignItems: "center", gap: ".5rem",
    padding: ".65rem .75rem",
};
const avatarFb: CSSProperties = {
    width: 32, height: 32, borderRadius: "50%",
    background: "linear-gradient(135deg, #1877f2, #6366f1)",
    color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
    fontWeight: 700, fontSize: ".8rem", flexShrink: 0,
};
const avatarIg: CSSProperties = {
    width: 32, height: 32, borderRadius: "50%",
    background: "linear-gradient(135deg, #f58529, #e1306c, #833ab4)",
    color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
    fontWeight: 700, fontSize: ".8rem", flexShrink: 0,
};
const captionText: CSSProperties = {
    whiteSpace: "pre-wrap", margin: ".25rem .75rem .75rem", fontSize: ".9rem",
};
const fbImage: CSSProperties = { width: "100%", display: "block" };
const missingImage: CSSProperties = {
    width: "100%", aspectRatio: "1 / 1",
    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
    background: "rgba(107,114,128,.06)", color: "#9ca3af", fontSize: ".85rem",
};
const fbActionBar: CSSProperties = {
    display: "flex", justifyContent: "space-around",
    padding: ".55rem .75rem", borderTop: "1px solid var(--line)",
    fontSize: ".85rem",
};
const igActionBar: CSSProperties = {
    display: "flex", alignItems: "center", gap: ".85rem",
    padding: ".55rem .75rem", borderTop: "1px solid var(--line)",
    fontSize: "1rem",
};