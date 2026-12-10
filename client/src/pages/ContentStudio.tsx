import {
    FormEvent,
    useEffect,
    useRef,
    useState,
    type CSSProperties,
    type ChangeEvent,
    type ReactNode,
} from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

interface Post {
    id: string;
    content: string;
    platforms: string[];
    status: string;
    scheduled_for: string | null;
    published_at: string | null;
    created_at: string;
    media_url: string | null;
}

interface DraftResponse {
    content: string;
}

/* ------------------------------------------------------------------ */
/*  Shared presentational helpers                                      */
/* ------------------------------------------------------------------ */

const STATUS_COLORS: Record<
    string,
    { color: string; soft: string }
> = {
    published: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    connected: { color: "#059669", soft: "rgba(5,150,105,.12)" },
    scheduled: { color: "#2563eb", soft: "rgba(37,99,235,.12)" },
    pending: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    paused: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    needs_review: { color: "#d97706", soft: "rgba(217,119,6,.14)" },
    draft: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    disabled: { color: "#6b7280", soft: "rgba(107,114,128,.14)" },
    failed: { color: "#dc2626", soft: "rgba(220,38,38,.12)" },
};

const DEFAULT_STATUS = {
    color: "#6b7280",
    soft: "rgba(107,114,128,.14)",
};
const statusColor = (s: string) =>
    STATUS_COLORS[(s || "").toLowerCase()] ?? DEFAULT_STATUS;

const PLATFORM_META: Record<
    string,
    { icon: string; color: string; soft: string; label: string }
> = {
    facebook: {
        icon: "bi-facebook",
        color: "#1877f2",
        soft: "rgba(24,119,242,.12)",
        label: "Facebook",
    },
    instagram: {
        icon: "bi-instagram",
        color: "#e1306c",
        soft: "rgba(225,48,108,.12)",
        label: "Instagram",
    },
};

const platformMeta = (p: string) =>
    PLATFORM_META[(p || "").toLowerCase()] ?? {
        icon: "bi-share-fill",
        color: "#6b7280",
        soft: "rgba(107,114,128,.14)",
        label: p,
    };

function IconBadge({
    icon,
    color,
    soft,
    size = 40,
}: {
    icon: string;
    color: string;
    soft: string;
    size?: number;
}) {
    return (
        <span
            aria-hidden="true"
            style={{
                width: size,
                height: size,
                borderRadius: Math.round(size * 0.3),
                background: soft,
                color,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: size * 0.46,
                flex: "0 0 auto",
            }}
        >
            <i className={`bi ${icon}`} />
        </span>
    );
}

function StatusPill({ status }: { status: string }) {
    const c = statusColor(status);
    return (
        <span
            className="pill"
            style={{
                color: c.color,
                background: c.soft,
                border: `1px solid ${c.color}33`,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: ".3rem",
            }}
        >
            <i
                className="bi bi-circle-fill"
                style={{ fontSize: ".45rem" }}
                aria-hidden="true"
            />
            {status.replace("_", " ")}
        </span>
    );
}

function CardTitle({
    icon,
    color,
    soft,
    children,
}: {
    icon: string;
    color: string;
    soft: string;
    children: ReactNode;
}) {
    return (
        <h3
            style={{
                display: "flex",
                alignItems: "center",
                gap: ".55rem",
                margin: 0,
            }}
        >
            <IconBadge
                icon={icon}
                color={color}
                soft={soft}
                size={28}
            />
            {children}
        </h3>
    );
}

function PlatformToggle({
    platform,
    active,
    onToggle,
}: {
    platform: string;
    active: boolean;
    onToggle: () => void;
}) {
    const m = platformMeta(platform);
    return (
        <button
            type="button"
            onClick={onToggle}
            aria-pressed={active}
            style={{
                display: "inline-flex",
                alignItems: "center",
                gap: ".4rem",
                padding: ".45rem .85rem",
                borderRadius: 999,
                border: `1px solid ${active ? m.color : "var(--line)"}`,
                background: active ? m.soft : "transparent",
                color: active ? m.color : "inherit",
                fontWeight: 600,
                fontSize: ".85rem",
                cursor: "pointer",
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

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function ContentStudio() {
    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [content, setContent] = useState("");
    const [platforms, setPlatforms] = useState<string[]>(["facebook"]);
    const [schedule, setSchedule] = useState("");
    const [theme, setTheme] = useState("");
    const [drafting, setDrafting] = useState(false);

    // ---- media state ----
    const [mediaUrl, setMediaUrl] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);
    const [generating, setGenerating] = useState<"photo" | "flyer" | null>(
        null
    );
    const [imagePrompt, setImagePrompt] = useState("");
    const [imageGenAvailable, setImageGenAvailable] = useState(false);
    const [mediaEndpointOk, setMediaEndpointOk] = useState<boolean | null>(
        null
    );
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const toast = useToast();

    async function load() {
        setLoading(true);
        setLoadError(null);
        try {
            const data = await api.get<Post[]>("/posts");
            setPosts(Array.isArray(data) ? data : []);
        } catch (e: any) {
            console.error("[POSTS LOAD ERROR]", e);
            setPosts([]);
            setLoadError(e?.error || "Failed to load posts");
            toast.push(e?.error || "Failed to load posts", "error");
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        load();

        api.get<{ enabled: boolean }>("/media/status")
            .then((s) => {
                setImageGenAvailable(!!s.enabled);
                setMediaEndpointOk(true);
            })
            .catch((err: any) => {
                setImageGenAvailable(false);
                setMediaEndpointOk(false);
                if (err?.status === 404) {
                    console.warn(
                        "[MEDIA] /api/media/status returned 404. " +
                        "Register mediaRouter in your Express entrypoint."
                    );
                }
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* ---------------- create post ---------------- */
    async function createPost(e: FormEvent) {
        e.preventDefault();

        if (platforms.includes("instagram") && !mediaUrl) {
            toast.push(
                "Instagram posts need an image. Upload or generate one first.",
                "error"
            );
            return;
        }

        // 🔥 CHANGE 1: If a schedule is set, set status directly to "scheduled"
        const postStatus = schedule ? "scheduled" : "draft";

        try {
            await api.post("/posts", {
                content,
                platforms,
                media_url: mediaUrl,
                status: postStatus,
                scheduled_for: schedule
                    ? new Date(schedule).toISOString()
                    : null,
            });

            // 🔥 CHANGE 2: Update toast notification
            toast.push(
                postStatus === "scheduled"
                    ? "Post scheduled successfully!"
                    : "Draft saved"
            );

            setContent("");
            setSchedule("");
            setTheme("");
            setImagePrompt("");
            setMediaUrl(null);
            load();
        } catch (e: any) {
            toast.push(e.error || "Failed to save post", "error");
        }
    }

    /* ---------------- AI caption ---------------- */
    async function draftWithAI() {
        if (!theme.trim()) {
            toast.push("Enter a theme first", "error");
            return;
        }
        setDrafting(true);
        try {
            const r = await api.post<DraftResponse>(
                "/agents/content/draft",
                { theme, platforms }
            );
            setContent(r.content);
            toast.push("AI draft ready");
        } catch (e: any) {
            toast.push(e.error, "error");
        } finally {
            setDrafting(false);
        }
    }

    /* ---------------- image upload ---------------- */
    async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.type.startsWith("image/")) {
            toast.push("Please choose an image file", "error");
            if (fileInputRef.current) fileInputRef.current.value = "";
            return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            toast.push("Image must be under 10 MB", "error");
            if (fileInputRef.current) fileInputRef.current.value = "";
            return;
        }

        setUploading(true);
        try {
            const r = await api.upload<{ url: string }>(
                "/media/upload",
                file
            );
            setMediaUrl(r.url);
            toast.push("Image uploaded");
        } catch (err: any) {
            const message =
                err?.status === 404
                    ? "Upload endpoint not found. Make sure mediaRouter is registered on the backend and the server was restarted."
                    : err?.error || "Upload failed";
            toast.push(message, "error");
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    }

    /* ---------------- AI image / flyer ---------------- */
    async function generateImage(kind: "photo" | "flyer") {
        if (!imagePrompt.trim()) {
            toast.push("Enter an image description first", "error");
            return;
        }
        setGenerating(kind);
        try {
            const r = await api.post<{ url: string }>("/media/generate", {
                prompt: imagePrompt.trim(),
                kind,
            });
            setMediaUrl(r.url);
            toast.push(
                kind === "flyer" ? "Flyer generated" : "Image generated"
            );
        } catch (err: any) {
            const message =
                err?.status === 404
                    ? "Image generator endpoint not found. Make sure mediaRouter is registered on the backend."
                    : err?.error || "Generation failed";
            toast.push(message, "error");
        } finally {
            setGenerating(null);
        }
    }

    /* ---------------- validations ---------------- */
    const instagramTooLong =
        platforms.includes("instagram") && content.length > 2200;
    const instagramNeedsMedia =
        platforms.includes("instagram") && !mediaUrl;
    const isBusy = uploading || generating !== null;

    const canSave =
        content.trim().length > 0 &&
        platforms.length > 0 &&
        !instagramTooLong &&
        !instagramNeedsMedia &&
        !isBusy;

    return (
        <>
            <div className="grid cols-2">
                {/* Compose -------------------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle
                            icon="bi-pencil-square"
                            color="#1d4ed8"
                            soft="rgba(29,78,216,.12)"
                        >
                            Compose
                        </CardTitle>
                    </div>

                    <form onSubmit={createPost}>
                        {/* AI theme prompt */}
                        <div style={aiThemeBox}>
                            <div
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: ".6rem",
                                    marginBottom: ".7rem",
                                }}
                            >
                                <IconBadge
                                    icon="bi-stars"
                                    color="#7c3aed"
                                    soft="rgba(124,58,237,.12)"
                                    size={32}
                                />
                                <div>
                                    <div
                                        style={{
                                            fontWeight: 600,
                                            fontSize: ".9rem",
                                        }}
                                    >
                                        AI theme prompt
                                    </div>
                                    <div className="muted small">
                                        Draft a caption
                                    </div>
                                </div>
                            </div>
                            <div className="row" style={{ gap: ".5rem" }}>
                                <input
                                    value={theme}
                                    onChange={(e) =>
                                        setTheme(e.target.value)
                                    }
                                    placeholder="e.g. volunteer appreciation week"
                                    style={{ flex: 1 }}
                                />
                                <button
                                    type="button"
                                    className="btn-sm btn-primary"
                                    onClick={draftWithAI}
                                    disabled={drafting}
                                    style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: ".35rem",
                                        whiteSpace: "nowrap",
                                    }}
                                >
                                    <i
                                        className={`bi ${drafting
                                            ? "bi-hourglass-split"
                                            : "bi-magic"
                                            }`}
                                    />
                                    {drafting ? "Drafting…" : "Draft"}
                                </button>
                            </div>
                        </div>

                        {/* Caption */}
                        <div className="form-row">
                            <label>Caption</label>
                            <textarea
                                rows={6}
                                value={content}
                                onChange={(e) =>
                                    setContent(e.target.value)
                                }
                                required
                            />
                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    marginTop: ".25rem",
                                }}
                            >
                                {instagramTooLong ? (
                                    <span
                                        className="small"
                                        style={{ color: "#dc2626" }}
                                    >
                                        <i
                                            className="bi bi-exclamation-triangle"
                                            style={{ marginRight: ".3rem" }}
                                        />
                                        Instagram limit is 2,200 characters
                                    </span>
                                ) : (
                                    <span />
                                )}
                                <span className="muted small">
                                    {content.length} characters
                                </span>
                            </div>
                        </div>

                        {/* Media ------------------------------------------- */}
                        <div className="form-row">
                            <label>Media</label>

                            {mediaEndpointOk === false && (
                                <div style={mediaWarningBox}>
                                    <i
                                        className="bi bi-exclamation-triangle"
                                        style={{ marginRight: ".35rem" }}
                                    />
                                    Media endpoints are not reachable. Register
                                    <code> mediaRouter </code>
                                    in your Express entrypoint
                                    (<code>app.use("/api/media", mediaRouter)</code>)
                                    and restart the server.
                                </div>
                            )}

                            {mediaUrl ? (
                                <div style={mediaPreviewWrapper}>
                                    <img
                                        src={mediaUrl}
                                        alt="Post media"
                                        style={mediaPreviewImg}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setMediaUrl(null)}
                                        style={mediaRemoveBtn}
                                        aria-label="Remove image"
                                    >
                                        <i className="bi bi-x-lg" /> Remove
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <div
                                        className="row"
                                        style={{
                                            flexWrap: "wrap",
                                            gap: ".5rem",
                                        }}
                                    >
                                        <label
                                            style={{
                                                ...uploadBtn,
                                                cursor: uploading
                                                    ? "wait"
                                                    : "pointer",
                                                opacity: uploading ? 0.6 : 1,
                                            }}
                                        >
                                            <i className="bi bi-upload" />
                                            {uploading
                                                ? "Uploading…"
                                                : "Upload from device"}
                                            <input
                                                ref={fileInputRef}
                                                type="file"
                                                accept="image/*"
                                                onChange={handleFileUpload}
                                                disabled={uploading}
                                                style={{ display: "none" }}
                                            />
                                        </label>
                                    </div>

                                    {imageGenAvailable && (
                                        <div style={aiImageBox}>
                                            <div
                                                style={{
                                                    display: "flex",
                                                    alignItems: "center",
                                                    gap: ".6rem",
                                                    marginBottom: ".6rem",
                                                }}
                                            >
                                                <IconBadge
                                                    icon="bi-image"
                                                    color="#0891b2"
                                                    soft="rgba(8,145,178,.12)"
                                                    size={28}
                                                />
                                                <div>
                                                    <div
                                                        style={{
                                                            fontWeight: 600,
                                                            fontSize: ".85rem",
                                                        }}
                                                    >
                                                        AI image
                                                    </div>
                                                    <div className="muted small">
                                                        Generate a photo or a
                                                        flyer
                                                    </div>
                                                </div>
                                            </div>

                                            <input
                                                value={imagePrompt}
                                                onChange={(e) =>
                                                    setImagePrompt(
                                                        e.target.value
                                                    )
                                                }
                                                placeholder="e.g. volunteers planting trees at sunrise"
                                                style={{
                                                    width: "100%",
                                                    marginBottom: ".5rem",
                                                }}
                                            />

                                            <div
                                                className="row"
                                                style={{
                                                    gap: ".5rem",
                                                    flexWrap: "wrap",
                                                }}
                                            >
                                                <button
                                                    type="button"
                                                    className="btn-sm"
                                                    onClick={() =>
                                                        generateImage("photo")
                                                    }
                                                    disabled={isBusy}
                                                    style={{
                                                        display:
                                                            "inline-flex",
                                                        alignItems:
                                                            "center",
                                                        gap: ".35rem",
                                                    }}
                                                >
                                                    <i
                                                        className={`bi ${generating ===
                                                            "photo"
                                                            ? "bi-hourglass-split"
                                                            : "bi-camera"
                                                            }`}
                                                    />
                                                    {generating === "photo"
                                                        ? "Generating…"
                                                        : "Generate photo"}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-sm"
                                                    onClick={() =>
                                                        generateImage("flyer")
                                                    }
                                                    disabled={isBusy}
                                                    style={{
                                                        display:
                                                            "inline-flex",
                                                        alignItems:
                                                            "center",
                                                        gap: ".35rem",
                                                    }}
                                                >
                                                    <i
                                                        className={`bi ${generating ===
                                                            "flyer"
                                                            ? "bi-hourglass-split"
                                                            : "bi-palette"
                                                            }`}
                                                    />
                                                    {generating === "flyer"
                                                        ? "Generating…"
                                                        : "Generate flyer"}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}

                            {instagramNeedsMedia && (
                                <div
                                    className="small"
                                    style={{
                                        color: "#dc2626",
                                        marginTop: ".4rem",
                                    }}
                                >
                                    <i
                                        className="bi bi-exclamation-triangle"
                                        style={{ marginRight: ".3rem" }}
                                    />
                                    Instagram requires an image.
                                </div>
                            )}
                        </div>

                        {/* Platforms */}
                        <div className="form-row">
                            <label>Platforms</label>
                            <div
                                className="row"
                                style={{
                                    flexWrap: "wrap",
                                    gap: ".5rem",
                                }}
                            >
                                {["facebook", "instagram"].map((p) => (
                                    <PlatformToggle
                                        key={p}
                                        platform={p}
                                        active={platforms.includes(p)}
                                        onToggle={() =>
                                            setPlatforms((cur) =>
                                                cur.includes(p)
                                                    ? cur.filter(
                                                        (x) => x !== p
                                                    )
                                                    : [...cur, p]
                                            )
                                        }
                                    />
                                ))}
                            </div>
                        </div>

                        {/* Schedule */}
                        <div className="form-row">
                            <label>Schedule</label>
                            <input
                                type="datetime-local"
                                value={schedule}
                                onChange={(e) =>
                                    setSchedule(e.target.value)
                                }
                            />
                            <div
                                className="muted small"
                                style={{ marginTop: ".25rem" }}
                            >
                                Leave blank to save as draft. Setting a time
                                schedules the post for automatic publishing.
                            </div>
                        </div>

                        <button
                            className="btn-primary"
                            disabled={!canSave}
                            style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: ".35rem",
                            }}
                        >
                            <i className={`bi ${isBusy ? "bi-arrow-repeat ag-spin" : "bi-check2-circle"}`} />

                            {/* 🔥 CHANGE 3: The button text */}
                            {isBusy ? "Processing media…" : schedule ? "Schedule post" : "Save draft"}
                        </button>
                    </form>
                </div>

                {/* Preview -------------------------------------------------- */}
                <div className="card">
                    <div className="card-header">
                        <CardTitle
                            icon="bi-eye"
                            color="#0891b2"
                            soft="rgba(8,145,178,.12)"
                        >
                            Preview
                        </CardTitle>
                    </div>
                    <PostPreview
                        platforms={platforms}
                        content={content}
                        mediaUrl={mediaUrl}
                    />
                </div>
            </div>

            {/* Posts -------------------------------------------------------- */}
            <div className="card mt-2">
                <div className="card-header">
                    <CardTitle
                        icon="bi-file-earmark-post"
                        color="#db2777"
                        soft="rgba(219,39,119,.12)"
                    >
                        Posts
                    </CardTitle>
                    <span className="small muted">
                        {posts.length} total
                    </span>
                </div>

                {loading ? (
                    <Spinner />
                ) : loadError ? (
                    <div
                        style={{
                            padding: "1.25rem 0",
                            color: "#dc2626",
                        }}
                    >
                        <div className="small">
                            <i
                                className="bi bi-exclamation-triangle"
                                style={{ marginRight: ".35rem" }}
                            />
                            Could not load posts: {loadError}
                        </div>
                        <button
                            type="button"
                            className="btn-sm"
                            onClick={() => load()}
                            style={{ marginTop: ".6rem" }}
                        >
                            <i
                                className="bi bi-arrow-clockwise"
                                style={{ marginRight: ".3rem" }}
                            />
                            Retry
                        </button>
                    </div>
                ) : posts.length === 0 ? (
                    <div
                        className="muted small"
                        style={{ padding: "1.25rem 0" }}
                    >
                        No posts yet.
                    </div>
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
                                            <div
                                                style={{
                                                    display: "flex",
                                                    alignItems: "center",
                                                    gap: ".6rem",
                                                }}
                                            >
                                                {p.media_url ? (
                                                    <img
                                                        src={p.media_url}
                                                        alt=""
                                                        style={thumbImgStyle}
                                                    />
                                                ) : (
                                                    <span
                                                        style={
                                                            thumbPlaceholderStyle
                                                        }
                                                    >
                                                        <i className="bi bi-image" />
                                                    </span>
                                                )}
                                                <span>
                                                    {p.content.slice(0, 80)}
                                                    {p.content.length > 80
                                                        ? "…"
                                                        : ""}
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            <div
                                                className="row"
                                                style={{
                                                    gap: ".3rem",
                                                    flexWrap: "wrap",
                                                }}
                                            >
                                                {p.platforms.map((x) => {
                                                    const m = platformMeta(x);
                                                    return (
                                                        <span
                                                            key={x}
                                                            className="tag"
                                                            style={{
                                                                color: m.color,
                                                                background:
                                                                    m.soft,
                                                                border: `1px solid ${m.color}33`,
                                                                display:
                                                                    "inline-flex",
                                                                alignItems:
                                                                    "center",
                                                                gap: ".25rem",
                                                            }}
                                                        >
                                                            <i
                                                                className={`bi ${m.icon}`}
                                                            />
                                                            {m.label}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                        </td>
                                        <td>
                                            <StatusPill status={p.status} />
                                        </td>
                                        <td className="muted small">
                                            {p.published_at ? (
                                                <span>
                                                    <i
                                                        className="bi bi-check-circle"
                                                        style={{
                                                            color: "#059669",
                                                            marginRight:
                                                                ".3rem",
                                                        }}
                                                    />
                                                    Published{" "}
                                                    {new Date(
                                                        p.published_at
                                                    ).toLocaleString()}
                                                </span>
                                            ) : p.scheduled_for ? (
                                                <span>
                                                    <i
                                                        className="bi bi-clock"
                                                        style={{
                                                            color: "#2563eb",
                                                            marginRight:
                                                                ".3rem",
                                                        }}
                                                    />
                                                    Scheduled{" "}
                                                    {new Date(
                                                        p.scheduled_for
                                                    ).toLocaleString()}
                                                </span>
                                            ) : (
                                                <span>
                                                    <i
                                                        className="bi bi-pencil"
                                                        style={{
                                                            marginRight:
                                                                ".3rem",
                                                        }}
                                                    />
                                                    Created{" "}
                                                    {new Date(
                                                        p.created_at
                                                    ).toLocaleDateString()}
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
        </>
    );
}

/* ------------------------------------------------------------------ */
/*  Preview                                                            */
/* ------------------------------------------------------------------ */

function PostPreview({
    platforms,
    content,
    mediaUrl,
}: {
    platforms: string[];
    content: string;
    mediaUrl?: string | null;
}) {
    const [tab, setTab] = useState<string>(platforms[0] ?? "facebook");

    useEffect(() => {
        if (!platforms.includes(tab)) {
            setTab(platforms[0] ?? "facebook");
        }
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
                <div
                    className="row"
                    style={{
                        gap: ".5rem",
                        marginBottom: ".85rem",
                        flexWrap: "wrap",
                    }}
                >
                    {platforms.map((p) => {
                        const m = platformMeta(p);
                        const isActive = p === active;
                        return (
                            <button
                                key={p}
                                type="button"
                                onClick={() => setTab(p)}
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: ".35rem",
                                    padding: ".35rem .75rem",
                                    borderRadius: 999,
                                    border: `1px solid ${isActive ? m.color : "var(--line)"
                                        }`,
                                    background: isActive
                                        ? m.soft
                                        : "transparent",
                                    color: isActive ? m.color : "inherit",
                                    fontWeight: 600,
                                    fontSize: ".8rem",
                                    cursor: "pointer",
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
            {active === "instagram" ? (
                <InstagramPreview content={content} mediaUrl={mediaUrl} />
            ) : (
                <FacebookPreview content={content} mediaUrl={mediaUrl} />
            )}
        </div>
    );
}

function FacebookPreview({
    content,
    mediaUrl,
}: {
    content: string;
    mediaUrl?: string | null;
}) {
    return (
        <div style={previewFrame}>
            <div style={previewHeader}>
                <div style={avatarFb}>Y</div>
                <div>
                    <div style={{ fontWeight: 600, fontSize: ".85rem" }}>
                        Your Page
                    </div>
                    <div className="muted small">Just now · 🌐</div>
                </div>
            </div>
            {content ? (
                <p style={captionText}>{content}</p>
            ) : (
                <p
                    className="muted small"
                    style={{ margin: ".25rem .75rem .75rem" }}
                >
                    Your caption will appear here…
                </p>
            )}
            {mediaUrl && (
                <img
                    src={mediaUrl}
                    alt=""
                    style={{
                        display: "block",
                        width: "100%",
                        borderTop: "1px solid var(--line)",
                        borderBottom: "1px solid var(--line)",
                    }}
                />
            )}
            <div style={fbActionBar}>
                <span>
                    <i
                        className="bi bi-hand-thumbs-up"
                        style={{ marginRight: ".3rem" }}
                    />
                    Like
                </span>
                <span>
                    <i
                        className="bi bi-chat"
                        style={{ marginRight: ".3rem" }}
                    />
                    Comment
                </span>
                <span>
                    <i
                        className="bi bi-share"
                        style={{ marginRight: ".3rem" }}
                    />
                    Share
                </span>
            </div>
        </div>
    );
}

function InstagramPreview({
    content,
    mediaUrl,
}: {
    content: string;
    mediaUrl?: string | null;
}) {
    return (
        <div style={previewFrame}>
            <div style={previewHeader}>
                <div style={avatarIg}>Y</div>
                <div style={{ fontWeight: 600, fontSize: ".85rem" }}>
                    yourpage
                </div>
            </div>
            {mediaUrl ? (
                <img
                    src={mediaUrl}
                    alt=""
                    style={{
                        display: "block",
                        width: "100%",
                        aspectRatio: "1 / 1",
                        objectFit: "cover",
                    }}
                />
            ) : (
                <div
                    style={{
                        width: "100%",
                        aspectRatio: "1 / 1",
                        background: "rgba(107,114,128,.08)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "var(--muted)",
                        fontSize: ".8rem",
                    }}
                >
                    <i
                        className="bi bi-image"
                        style={{ marginRight: ".35rem" }}
                    />
                    Image required for Instagram
                </div>
            )}
            <div style={igActionBar}>
                <i className="bi bi-heart" />
                <i className="bi bi-chat" />
                <i className="bi bi-send" />
                <span style={{ flex: 1 }} />
                <i className="bi bi-bookmark" />
            </div>
            <div
                style={{
                    padding: ".25rem .75rem .75rem",
                    fontSize: ".85rem",
                }}
            >
                {content ? (
                    <>
                        <strong>yourpage</strong>{" "}
                        <span style={{ whiteSpace: "pre-wrap" }}>
                            {content}
                        </span>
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

const aiImageBox: CSSProperties = {
    marginTop: ".75rem",
    padding: ".75rem .85rem",
    background: "rgba(8,145,178,.06)",
    border: "1px solid rgba(8,145,178,.18)",
    borderRadius: 12,
};

const mediaWarningBox: CSSProperties = {
    marginBottom: ".6rem",
    padding: ".6rem .8rem",
    borderRadius: 8,
    background: "rgba(220,38,38,.08)",
    border: "1px solid rgba(220,38,38,.2)",
    color: "#dc2626",
    fontSize: ".8rem",
    lineHeight: 1.5,
};

const uploadBtn: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: ".35rem",
    padding: ".5rem .85rem",
    borderRadius: 9,
    border: "1px dashed var(--line)",
    background: "transparent",
    fontSize: ".85rem",
    fontWeight: 600,
};

const mediaPreviewWrapper: CSSProperties = {
    position: "relative",
    borderRadius: 12,
    overflow: "hidden",
    border: "1px solid var(--line)",
};
const mediaPreviewImg: CSSProperties = {
    width: "100%",
    display: "block",
    maxHeight: 320,
    objectFit: "cover",
};
const mediaRemoveBtn: CSSProperties = {
    position: "absolute",
    top: 8,
    right: 8,
    background: "rgba(0,0,0,.65)",
    color: "#fff",
    border: "none",
    borderRadius: 6,
    padding: ".25rem .6rem",
    cursor: "pointer",
    fontSize: ".8rem",
};

const previewFrame: CSSProperties = {
    border: "1px solid var(--line)",
    borderRadius: 12,
    background: "var(--surface, #fff)",
    overflow: "hidden",
    boxShadow: "0 1px 2px rgba(0,0,0,.04)",
};
const previewHeader: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: ".5rem",
    padding: ".65rem .75rem",
};
const avatarFb: CSSProperties = {
    width: 32,
    height: 32,
    borderRadius: "50%",
    background: "linear-gradient(135deg, #1877f2, #6366f1)",
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 700,
    fontSize: ".8rem",
    flexShrink: 0,
};
const avatarIg: CSSProperties = {
    width: 32,
    height: 32,
    borderRadius: "50%",
    background: "linear-gradient(135deg, #f58529, #e1306c, #833ab4)",
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 700,
    fontSize: ".8rem",
    flexShrink: 0,
};
const captionText: CSSProperties = {
    whiteSpace: "pre-wrap",
    margin: ".25rem .75rem .75rem",
    fontSize: ".9rem",
};
const fbActionBar: CSSProperties = {
    display: "flex",
    justifyContent: "space-around",
    padding: ".55rem .75rem",
    borderTop: "1px solid var(--line)",
    fontSize: ".85rem",
};
const igActionBar: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: ".85rem",
    padding: ".55rem .75rem",
    borderTop: "1px solid var(--line)",
    fontSize: "1rem",
};

const thumbImgStyle: CSSProperties = {
    width: 40,
    height: 40,
    objectFit: "cover",
    borderRadius: 6,
    border: "1px solid var(--line)",
    flexShrink: 0,
};
const thumbPlaceholderStyle: CSSProperties = {
    width: 40,
    height: 40,
    borderRadius: 6,
    border: "1px dashed var(--line)",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    color: "var(--muted)",
    flexShrink: 0,
};