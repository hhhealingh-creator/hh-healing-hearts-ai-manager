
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

interface FlyerPhoto {
    id: string;
    original_filename?: string | null;
    filename?: string | null;
    core_value?: string | null;
    status?: string | null;
    caption?: string | null;
    alt_text?: string | null;
    url?: string | null;
    public_url?: string | null;
    signed_url?: string | null;
    image_url?: string | null;
    photo_url?: string | null;
    signedUrl?: string | null;
    [key: string]: unknown;
}

interface FlyerPhotosResponse {
    photos?: FlyerPhoto[];
    coreValues?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// IMAGE STUDIO TYPES + PRESETS
// ─────────────────────────────────────────────────────────────────────────────

type ImageKind = "photo" | "flyer";
type AspectRatio = "square" | "portrait" | "landscape";

type FlyerPurpose =
    | "donation"
    | "event"
    | "community-outreach"
    | "awareness"
    | "volunteer"
    | "program"
    | "general";

const FLYER_PURPOSES: {
    id: FlyerPurpose;
    label: string;
    description: string;
}[] = [
        { id: "event", label: "Event Announcement", description: "RSVP, date, venue" },
        { id: "donation", label: "Donation / Fundraising", description: "Appeal + donate CTA" },
        { id: "community-outreach", label: "Community Outreach", description: "Welcome new communities" },
        { id: "awareness", label: "Awareness Campaign", description: "Raise awareness, stat-driven" },
        { id: "volunteer", label: "Volunteer Recruitment", description: "Recruit helpers" },
        { id: "program", label: "Program Overview", description: "Explain a service" },
        { id: "general", label: "General / Other", description: "Any announcement" },
    ];

const PURPOSE_DEFAULT_DESIGN: Record<FlyerPurpose, string> = {
    event: "bold-split",
    donation: "bold-banner",
    "community-outreach": "editorial-classic",
    awareness: "bold-banner",
    volunteer: "minimal-luxe",
    program: "bento-modern",
    general: "editorial-classic",
};

const FLYER_DESIGNS: { id: string; label: string }[] = [
    { id: "editorial-classic", label: "Editorial Classic" },
    { id: "bold-banner", label: "Bold Banner" },
    { id: "minimal-luxe", label: "Minimal Luxe" },
    { id: "magazine-cover", label: "Magazine Cover" },
    { id: "bento-modern", label: "Bento Modern" },
    { id: "vintage-emblem", label: "Vintage Emblem" },
    { id: "dark-dramatic", label: "Dark Dramatic" },
    { id: "photo-card", label: "Photo Card" },
    { id: "bold-split", label: "Bold Split" },
    { id: "modern-geometric", label: "Modern Geometric" },
];

const PHOTO_STYLES: { id: string; label: string }[] = [
    { id: "warm", label: "Warm documentary" },
    { id: "studio", label: "Studio portrait" },
    { id: "lifestyle", label: "Lifestyle candid" },
    { id: "editorial", label: "Editorial magazine" },
    { id: "outdoor", label: "Outdoor golden hour" },
    { id: "flat-lay", label: "Flat lay / still life" },
];

// ─────────────────────────────────────────────────────────────────────────────
// STATUS / PLATFORM PALETTES
// ─────────────────────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, { color: string; soft: string }> = {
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

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_IMAGE_DESCRIPTION_LENGTH = 30;

// ─────────────────────────────────────────────────────────────────────────────
// IMAGE DESCRIPTION PROMPTS
// ─────────────────────────────────────────────────────────────────────────────

const FLYER_DESCRIPTION_PLACEHOLDER =
    "Describe the visual scene you want on your flyer.\n\n" +
    "Example:\n" +
    "Create a vibrant, professional community outreach flyer featuring a diverse group of African families and volunteers gathered in a welcoming community centre. Show volunteers interacting warmly with parents and children. Include natural expressions, genuine smiles, warm lighting and an uplifting atmosphere. Use a clean, modern composition with clear space for the headline and event details. Use a polished nonprofit campaign aesthetic.";

const PHOTO_DESCRIPTION_PLACEHOLDER =
    "Describe the photograph you want to create.\n\n" +
    "Example:\n" +
    "Create a realistic documentary-style photograph of a diverse group of African volunteers planting trees in a community garden at sunrise. Show people actively working together, wearing casual outdoor clothing, with young trees and greenery in the background. Capture natural expressions, authentic interactions, warm golden sunlight and a hopeful atmosphere. Use professional photography, realistic skin textures and natural colours.";

const IMAGE_DESCRIPTION_GUIDANCE: Record<ImageKind, string> = {
    flyer:
        "Describe the people, activities, setting, composition, lighting, mood and visual arrangement. " +
        "Your caption will provide the flyer headline, message and call to action.",
    photo:
        "Describe the subjects, actions, environment, clothing, lighting, camera perspective, " +
        "photographic style and atmosphere.",
};

// ─────────────────────────────────────────────────────────────────────────────
// RAW PHOTO HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function getFlyerPhotoUrl(photo: FlyerPhoto): string | null {
    const possibleUrls = [
        photo.url,
        photo.public_url,
        photo.signed_url,
        photo.image_url,
        photo.photo_url,
        photo.signedUrl,
    ];

    const found = possibleUrls.find(
        (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
    );

    return found ?? null;
}

function getFlyerPhotoName(photo: FlyerPhoto): string {
    return (
        photo.original_filename ||
        photo.filename ||
        photo.caption ||
        `Raw photo ${photo.id.slice(0, 8)}`
    );
}

function formatCoreValue(value?: string | null): string {
    if (!value) return "Uncategorised";

    return value
        .replace(/_/g, " ")
        .replace(/-/g, " ")
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// ─────────────────────────────────────────────────────────────────────────────
// SHARED UI PRIMITIVES
// ─────────────────────────────────────────────────────────────────────────────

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
            <IconBadge icon={icon} color={color} soft={soft} size={28} />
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

// ─────────────────────────────────────────────────────────────────────────────
// CONTENT STUDIO
// ─────────────────────────────────────────────────────────────────────────────

export function ContentStudio() {
    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selectedPostIds, setSelectedPostIds] = useState<string[]>([]);
    const [deletingPostIds, setDeletingPostIds] = useState<string[]>([]);
    const [bulkDeleting, setBulkDeleting] = useState(false);

    const [content, setContent] = useState("");
    const [platforms, setPlatforms] = useState<string[]>(["facebook"]);
    const [schedule, setSchedule] = useState("");
    const [theme, setTheme] = useState("");
    const [drafting, setDrafting] = useState(false);

    const [mediaUrl, setMediaUrl] = useState<string | null>(null);

    // General media upload remains separate from Raw Photo Library.
    const [referenceImageKey, setReferenceImageKey] = useState<string | null>(null);
    const [referenceImageUrl, setReferenceImageUrl] = useState<string | null>(null);

    const [uploading, setUploading] = useState(false);
    const [generating, setGenerating] = useState<ImageKind | null>(null);
    const [imagePrompt, setImagePrompt] = useState("");
    const [imageGenAvailable, setImageGenAvailable] = useState(false);
    const [mediaEndpointOk, setMediaEndpointOk] = useState<boolean | null>(null);

    // Raw Photo Library state.
    const [flyerPhotos, setFlyerPhotos] = useState<FlyerPhoto[]>([]);
    const [flyerPhotosLoading, setFlyerPhotosLoading] = useState(false);
    const [flyerPhotosError, setFlyerPhotosError] = useState<string | null>(null);
    const [selectedFlyerPhotoId, setSelectedFlyerPhotoId] = useState("");

    const fileInputRef = useRef<HTMLInputElement | null>(null);

    // Image studio controls.
    const [imageKind, setImageKind] = useState<ImageKind>("flyer");
    const [imagePurpose, setImagePurpose] = useState<FlyerPurpose>("event");
    const [imageStyle, setImageStyle] = useState<string>("bold-split");
    const [aspectRatio, setAspectRatio] = useState<AspectRatio>("portrait");
    const [addLogo, setAddLogo] = useState<boolean>(true);
    const [designSeed, setDesignSeed] = useState<number>(0);

    const toast = useToast();

    async function load() {
        setLoading(true);
        setLoadError(null);

        try {
            const data = await api.get<Post[]>("/posts");
            const loadedPosts = Array.isArray(data) ? data : [];
            setPosts(loadedPosts);
            const loadedIds = new Set(loadedPosts.map((post) => post.id));
            setSelectedPostIds((current) =>
                current.filter((id) => loadedIds.has(id)),
            );
        } catch (e: any) {
            console.error("[POSTS LOAD ERROR]", e);
            setPosts([]);
            setLoadError(e?.error || "Failed to load posts");
            toast.push(e?.error || "Failed to load posts", "error");
        } finally {
            setLoading(false);
        }
    }

    function togglePostSelection(id: string) {
        setSelectedPostIds((current) =>
            current.includes(id)
                ? current.filter((postId) => postId !== id)
                : [...current, id],
        );
    }

    const allPostsSelected =
        posts.length > 0 && posts.every((post) => selectedPostIds.includes(post.id));

    function toggleSelectAllPosts() {
        setSelectedPostIds(allPostsSelected ? [] : posts.map((post) => post.id));
    }

    async function deletePost(id: string) {
        const post = posts.find((item) => item.id === id);
        if (!post || bulkDeleting || deletingPostIds.includes(id)) return;

        const confirmed = window.confirm(
            `Are you sure you want to permanently delete this post?\n\n${post.content.slice(0, 150)}`,
        );
        if (!confirmed) return;

        setDeletingPostIds((current) => [...current, id]);
        try {
            await api.del(`/posts/${encodeURIComponent(id)}`);
            setPosts((current) => current.filter((item) => item.id !== id));
            setSelectedPostIds((current) => current.filter((postId) => postId !== id));
            toast.push("Post deleted successfully.");
        } catch (error: any) {
            console.error("[POST DELETE ERROR]", error);
            toast.push(error?.error || "Failed to delete post.", "error");
        } finally {
            setDeletingPostIds((current) => current.filter((postId) => postId !== id));
        }
    }

    async function deleteSelectedPosts() {
        const ids = posts
            .filter((post) => selectedPostIds.includes(post.id))
            .map((post) => post.id);
        if (ids.length === 0 || bulkDeleting) return;

        const confirmed = window.confirm(
            `Permanently delete ${ids.length} selected post(s)? This cannot be undone.`,
        );
        if (!confirmed) return;

        setBulkDeleting(true);
        const deleted: string[] = [];
        const failed: string[] = [];
        try {
            for (const id of ids) {
                try {
                    await api.del(`/posts/${encodeURIComponent(id)}`);
                    deleted.push(id);
                } catch (error) {
                    console.error(`[BULK POST DELETE ERROR: ${id}]`, error);
                    failed.push(id);
                }
            }

            if (deleted.length > 0) {
                const deletedSet = new Set(deleted);
                setPosts((current) => current.filter((post) => !deletedSet.has(post.id)));
            }
            setSelectedPostIds(failed);
            if (failed.length === 0) {
                toast.push(`${deleted.length} post(s) deleted successfully.`);
            } else {
                toast.push(
                    `${deleted.length} deleted; ${failed.length} failed. The failed posts remain selected.`,
                    "error",
                );
            }
        } finally {
            setBulkDeleting(false);
        }
    }

    // Load only photos the backend considers eligible for flyer generation.
    async function loadFlyerPhotos() {
        setFlyerPhotosLoading(true);
        setFlyerPhotosError(null);

        try {
            const response = await api.get<FlyerPhotosResponse>(
                "/media/flyer-photos",
            );

            const photos = Array.isArray(response?.photos)
                ? response.photos.filter(
                    (photo) =>
                        photo &&
                        typeof photo.id === "string" &&
                        photo.id.length > 0,
                )
                : [];

            setFlyerPhotos(photos);

            // Clear a selection that is no longer eligible.
            setSelectedFlyerPhotoId((current) =>
                current && photos.some((photo) => photo.id === current)
                    ? current
                    : "",
            );
        } catch (error: any) {
            console.error("[FLYER PHOTOS LOAD ERROR]", error);
            setFlyerPhotos([]);
            setFlyerPhotosError(
                error?.error ||
                error?.message ||
                "Could not load eligible Raw Photo Library photos.",
            );
        } finally {
            setFlyerPhotosLoading(false);
        }
    }

    useEffect(() => {
        load();

        api.get<{ enabled: boolean }>("/media/status")
            .then((s) => {
                setImageGenAvailable(!!s.enabled);
                setMediaEndpointOk(true);
            })
            .catch(() => {
                setImageGenAvailable(false);
                setMediaEndpointOk(false);
            });

        loadFlyerPhotos();
        // Initial data loading only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    async function createPost(e: FormEvent) {
        e.preventDefault();

        if (platforms.includes("instagram") && !mediaUrl) {
            toast.push(
                "Instagram requires an image. Upload or generate one first.",
                "error",
            );
            return;
        }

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

            toast.push(
                postStatus === "scheduled"
                    ? "Post scheduled automatically!"
                    : "Draft saved",
            );

            setContent("");
            setSchedule("");
            setTheme("");
            setImagePrompt("");
            setMediaUrl(null);
            setReferenceImageKey(null);
            setReferenceImageUrl(null);
            setSelectedFlyerPhotoId("");

            await load();
        } catch (e: any) {
            toast.push(e.error || "Failed to save post", "error");
        }
    }

    async function draftWithAI() {
        if (!theme.trim()) {
            toast.push("Enter a theme first", "error");
            return;
        }

        setDrafting(true);

        try {
            const r = await api.post<DraftResponse>(
                "/agents/content/draft",
                { theme, platforms },
            );

            setContent(r.content);
            toast.push("AI draft ready");
        } catch (e: any) {
            toast.push(e.error || "AI drafting failed", "error");
        } finally {
            setDrafting(false);
        }
    }

    async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];

        if (!file) return;

        if (!file.type.startsWith("image/")) {
            toast.push("Please choose an image file", "error");

            if (fileInputRef.current) {
                fileInputRef.current.value = "";
            }

            return;
        }

        if (file.size > MAX_IMAGE_BYTES) {
            toast.push("Image must be under 10 MB", "error");

            if (fileInputRef.current) {
                fileInputRef.current.value = "";
            }

            return;
        }

        setUploading(true);

        try {
            // This is the normal media upload endpoint.
            // It is not a Raw Photo Library upload.
            const r = await api.upload<{ url: string; key: string }>(
                "/media/upload",
                file,
            );

            setMediaUrl(r.url);
            setReferenceImageUrl(r.url);
            setReferenceImageKey(r.key);

            toast.push("Image uploaded as a media/reference image");
        } catch (err: any) {
            toast.push(err?.error || "Upload failed", "error");
        } finally {
            setUploading(false);

            if (fileInputRef.current) {
                fileInputRef.current.value = "";
            }
        }
    }

    async function generateImage() {
        const description = imagePrompt.trim();

        if (!description) {
            toast.push(
                "Please describe the flyer or photo you want to create.",
                "error",
            );
            return;
        }

        if (description.length < MIN_IMAGE_DESCRIPTION_LENGTH) {
            toast.push(
                `Please provide a more detailed visual description (at least ${MIN_IMAGE_DESCRIPTION_LENGTH} characters).`,
                "error",
            );
            return;
        }

        if (imageKind === "flyer" && selectedFlyerPhotoId) {
            const selectedPhoto = flyerPhotos.find(
                (photo) => photo.id === selectedFlyerPhotoId,
            );

            if (!selectedPhoto) {
                toast.push(
                    "The selected Raw Photo Library image is no longer available. Refresh the photo list.",
                    "error",
                );
                return;
            }
        }

        setGenerating(imageKind);

        try {
            const caption = content.trim();

            const logoPlacementInstruction = addLogo
                ? ` Include the Healing Hearts brand logo on the LEFT side of the ` +
                `composition, clearly visible and professionally aligned. Place it ` +
                `inside the canvas with comfortable padding; do not put it in the ` +
                `centre or on the right, and do not crop, stretch, cover or distort it.`
                : " Do not add a logo or brand mark.";

            const finalPrompt =
                imageKind === "flyer"
                    ? `${description}

FLYER DESIGN INSTRUCTIONS:
` +
                    `Use the visual description above as the primary visual direction. ` +
                    `Follow the requested subjects, activities, setting, composition, ` +
                    `lighting, mood and visual arrangement. Create a complete, ` +
                    `professional flyer. Keep all important text, people, logos and ` +
                    `objects fully inside the canvas with safe margins. Do not crop ` +
                    `or cut off any important element.` +
                    `${logoPlacementInstruction}

` +
                    `FLYER TEXT / CAPTION:
${caption || "Create an appropriate headline and call to action."}`
                    : `${description}

PHOTO DESIGN INSTRUCTIONS:
` +
                    `Follow the visual description closely and keep the full subject ` +
                    `inside the image with safe margins.${logoPlacementInstruction}`;

            const r = await api.post<{
                url: string;
                usedReferenceImage?: boolean;
                usedSourcePhoto?: boolean;
                sourcePhotoId?: string | null;
                photoSelection?: string;
            }>("/media/generate", {
                prompt: finalPrompt,
                visualDescription: description,
                caption: caption || undefined,
                kind: imageKind,
                purpose: imageKind === "flyer" ? imagePurpose : undefined,
                design: imageKind === "flyer" ? imageStyle : undefined,
                style: imageKind === "photo" ? imageStyle : undefined,
                aspectRatio,
                addLogo,
                logoPosition: addLogo ? "left" : undefined,

                // Actual Raw Photo Library source photo.
                photoId:
                    imageKind === "flyer" && selectedFlyerPhotoId
                        ? selectedFlyerPhotoId
                        : undefined,

                // Optional general media reference. This is supplementary.
                referenceImageKey: referenceImageKey || undefined,

                variantSeed: designSeed,
            });

            if (!r?.url) {
                throw new Error(
                    "The image generation service returned no image URL.",
                );
            }

            setMediaUrl(r.url);

            if (imageKind === "flyer") {
                if (r.usedSourcePhoto) {
                    toast.push(
                        "Flyer generated using an eligible Raw Photo Library image.",
                    );
                } else {
                    toast.push(
                        "Flyer generated successfully. No Raw Photo Library source was reported.",
                    );
                }
            } else {
                toast.push("Photo generated successfully");
            }
        } catch (err: any) {
            console.error("[IMAGE GENERATION ERROR]", err);

            toast.push(
                err?.error ||
                err?.message ||
                "Image generation failed. Please try again.",
                "error",
            );
        } finally {
            setGenerating(null);
        }
    }

    function shuffleDesign() {
        setDesignSeed((s) => s + 1);
    }

    function changePurpose(next: FlyerPurpose) {
        setImagePurpose(next);

        const suggested = PURPOSE_DEFAULT_DESIGN[next];

        if (suggested) {
            setImageStyle(suggested);
        }
    }

    function changeImageKind(next: ImageKind) {
        setImageKind(next);
        setImagePrompt("");

        if (next === "flyer") {
            setImagePurpose("event");
            setImageStyle("bold-split");
            setAspectRatio("portrait");

            // Refresh whenever the user switches to flyer mode.
            loadFlyerPhotos();
        } else {
            setImageStyle("warm");
            setAspectRatio("square");
        }
    }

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

    const activePurpose = FLYER_PURPOSES.find(
        (p) => p.id === imagePurpose,
    );

    const imageDescriptionValid =
        imagePrompt.trim().length >= MIN_IMAGE_DESCRIPTION_LENGTH;

    const selectedFlyerPhoto = flyerPhotos.find(
        (photo) => photo.id === selectedFlyerPhotoId,
    );

    return (
        <>
            {/* COMPOSE + PREVIEW GRID */}
            <div className="grid cols-2">
                {/* COMPOSE CARD */}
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
                        {/* AI CAPTION DRAFTING */}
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
                                    <div style={{ fontWeight: 600, fontSize: ".9rem" }}>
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
                                    onChange={(e) => setTheme(e.target.value)}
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

                        {/* CAPTION */}
                        <div className="form-row">
                            <label>Caption</label>

                            <textarea
                                rows={6}
                                value={content}
                                onChange={(e) => setContent(e.target.value)}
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

                            <div
                                className="muted small"
                                style={{
                                    marginTop: ".35rem",
                                    fontSize: ".75rem",
                                }}
                            >
                                <i
                                    className="bi bi-info-circle"
                                    style={{ marginRight: ".3rem" }}
                                />
                                This caption is also sent to the flyer AI as its
                                primary source. Whatever you write here shapes
                                the flyer's headline, CTA and body.
                            </div>
                        </div>

                        {/* MEDIA AND AI IMAGE STUDIO */}
                        <div className="form-row">
                            <label>Media</label>

                            {mediaEndpointOk === false && (
                                <div style={mediaWarningBox}>
                                    <i
                                        className="bi bi-exclamation-triangle"
                                        style={{ marginRight: ".35rem" }}
                                    />
                                    Media endpoints are not reachable. Register{" "}
                                    <code>mediaRouter</code> in Express.
                                </div>
                            )}

                            {mediaUrl && (
                                <div style={mediaPreviewWrapper}>
                                    <img
                                        src={mediaUrl}
                                        alt="Post media"
                                        style={mediaPreviewImg}
                                    />

                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMediaUrl(null);
                                            setReferenceImageKey(null);
                                            setReferenceImageUrl(null);
                                        }}
                                        style={mediaRemoveBtn}
                                        aria-label="Remove image"
                                    >
                                        <i className="bi bi-x-lg" /> Remove
                                    </button>
                                </div>
                            )}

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
                                        cursor: uploading ? "wait" : "pointer",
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

                            {referenceImageUrl && (
                                <div
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: ".65rem",
                                        marginTop: ".6rem",
                                        fontSize: ".82rem",
                                        color: "var(--muted, #64748b)",
                                    }}
                                >
                                    <img
                                        src={referenceImageUrl}
                                        alt="Uploaded AI reference"
                                        style={{
                                            width: 58,
                                            height: 58,
                                            objectFit: "cover",
                                            borderRadius: 8,
                                            border: "1px solid #e2e8f0",
                                        }}
                                    />

                                    <span>
                                        This upload is stored in general Media and
                                        can be used as an optional AI reference.
                                        It is not automatically an approved Raw
                                        Photo Library source.
                                    </span>
                                </div>
                            )}

                            {imageGenAvailable && (
                                <div style={aiImageBox}>
                                    {/* IMAGE STUDIO HEADER */}
                                    <div
                                        style={{
                                            display: "flex",
                                            alignItems: "center",
                                            gap: ".6rem",
                                            marginBottom: ".8rem",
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
                                                AI image studio
                                            </div>

                                            <div className="muted small">
                                                On-brand flyers and photos
                                                with your logo
                                            </div>
                                        </div>
                                    </div>

                                    {/* IMAGE DESCRIPTION */}
                                    <div style={{ marginBottom: ".8rem" }}>
                                        <label
                                            htmlFor="image-visual-description"
                                            style={{
                                                display: "block",
                                                fontWeight: 600,
                                                fontSize: ".85rem",
                                                marginBottom: ".4rem",
                                            }}
                                        >
                                            <i
                                                className="bi bi-card-text"
                                                style={{
                                                    marginRight: ".4rem",
                                                    color: "#0891b2",
                                                }}
                                            />

                                            {imageKind === "flyer"
                                                ? "Describe the flyer design and visual scene"
                                                : "Describe the photo you want to create"}
                                        </label>

                                        <textarea
                                            id="image-visual-description"
                                            value={imagePrompt}
                                            onChange={(e) =>
                                                setImagePrompt(e.target.value)
                                            }
                                            rows={6}
                                            placeholder={
                                                imageKind === "flyer"
                                                    ? FLYER_DESCRIPTION_PLACEHOLDER
                                                    : PHOTO_DESCRIPTION_PLACEHOLDER
                                            }
                                            minLength={MIN_IMAGE_DESCRIPTION_LENGTH}
                                            style={{
                                                width: "100%",
                                                minHeight: 150,
                                                resize: "vertical",
                                                lineHeight: 1.6,
                                                padding: ".75rem",
                                                borderRadius: 9,
                                                fontFamily: "inherit",
                                                fontSize: ".85rem",
                                                boxSizing: "border-box",
                                            }}
                                        />

                                        <div
                                            style={{
                                                display: "flex",
                                                justifyContent: "space-between",
                                                alignItems: "flex-start",
                                                gap: ".5rem",
                                                marginTop: ".4rem",
                                            }}
                                        >
                                            <span
                                                className="muted small"
                                                style={{
                                                    fontSize: ".75rem",
                                                    lineHeight: 1.5,
                                                }}
                                            >
                                                <i
                                                    className="bi bi-lightbulb"
                                                    style={{ marginRight: ".3rem" }}
                                                />
                                                {IMAGE_DESCRIPTION_GUIDANCE[imageKind]}
                                            </span>

                                            <span
                                                className="small"
                                                style={{
                                                    flexShrink: 0,
                                                    color: imageDescriptionValid
                                                        ? "#059669"
                                                        : "#d97706",
                                                    fontWeight: 600,
                                                }}
                                            >
                                                {imagePrompt.length} chars
                                            </span>
                                        </div>

                                        {imagePrompt.trim().length > 0 &&
                                            !imageDescriptionValid && (
                                                <div
                                                    className="small"
                                                    style={{
                                                        color: "#d97706",
                                                        marginTop: ".35rem",
                                                    }}
                                                >
                                                    <i
                                                        className="bi bi-info-circle"
                                                        style={{ marginRight: ".3rem" }}
                                                    />
                                                    Please provide at least{" "}
                                                    {MIN_IMAGE_DESCRIPTION_LENGTH}{" "}
                                                    characters describing the image.
                                                </div>
                                            )}
                                    </div>

                                    {/* PHOTO / FLYER TOGGLE */}
                                    <div
                                        className="row"
                                        style={{
                                            gap: ".4rem",
                                            marginBottom: ".7rem",
                                            flexWrap: "wrap",
                                        }}
                                    >
                                        {(["flyer", "photo"] as ImageKind[]).map((k) => (
                                            <button
                                                key={k}
                                                type="button"
                                                onClick={() => changeImageKind(k)}
                                                className="btn-sm"
                                                style={{
                                                    borderColor:
                                                        imageKind === k
                                                            ? "#0891b2"
                                                            : "var(--line)",
                                                    background:
                                                        imageKind === k
                                                            ? "rgba(8,145,178,.12)"
                                                            : "transparent",
                                                    color:
                                                        imageKind === k
                                                            ? "#0891b2"
                                                            : "inherit",
                                                    textTransform: "capitalize",
                                                }}
                                            >
                                                <i
                                                    className={`bi ${k === "flyer"
                                                        ? "bi-palette"
                                                        : "bi-camera"
                                                        }`}
                                                    style={{ marginRight: ".3rem" }}
                                                />
                                                {k}
                                            </button>
                                        ))}
                                    </div>

                                    {/* RAW PHOTO LIBRARY SELECTOR */}
                                    {imageKind === "flyer" && (
                                        <div style={rawPhotoSelectorBox}>
                                            <div
                                                style={{
                                                    display: "flex",
                                                    justifyContent: "space-between",
                                                    alignItems: "center",
                                                    gap: ".5rem",
                                                    marginBottom: ".45rem",
                                                }}
                                            >
                                                <label
                                                    htmlFor="raw-flyer-photo"
                                                    style={{
                                                        display: "block",
                                                        fontWeight: 600,
                                                        fontSize: ".85rem",
                                                    }}
                                                >
                                                    <i
                                                        className="bi bi-images"
                                                        style={{
                                                            color: "#0891b2",
                                                            marginRight: ".4rem",
                                                        }}
                                                    />
                                                    Raw Photo Library source
                                                </label>

                                                <button
                                                    type="button"
                                                    className="btn-sm"
                                                    onClick={loadFlyerPhotos}
                                                    disabled={flyerPhotosLoading}
                                                    title="Refresh eligible photos"
                                                >
                                                    <i
                                                        className={`bi ${flyerPhotosLoading
                                                            ? "bi-arrow-repeat ag-spin"
                                                            : "bi-arrow-clockwise"
                                                            }`}
                                                    />
                                                    {" "}Refresh
                                                </button>
                                            </div>

                                            <select
                                                id="raw-flyer-photo"
                                                value={selectedFlyerPhotoId}
                                                onChange={(e) =>
                                                    setSelectedFlyerPhotoId(e.target.value)
                                                }
                                                disabled={flyerPhotosLoading}
                                                style={{ width: "100%" }}
                                            >
                                                <option value="">
                                                    Automatically select an eligible photo
                                                </option>

                                                {flyerPhotos.map((photo) => (
                                                    <option
                                                        key={photo.id}
                                                        value={photo.id}
                                                    >
                                                        {getFlyerPhotoName(photo)} —{" "}
                                                        {formatCoreValue(photo.core_value)}
                                                    </option>
                                                ))}
                                            </select>

                                            {flyerPhotosLoading && (
                                                <div
                                                    className="muted small"
                                                    style={{ marginTop: ".45rem" }}
                                                >
                                                    <i className="bi bi-arrow-repeat ag-spin" />
                                                    {" "}Loading eligible Raw Photo Library images…
                                                </div>
                                            )}

                                            {!flyerPhotosLoading &&
                                                flyerPhotosError && (
                                                    <div
                                                        className="small"
                                                        style={{
                                                            color: "#dc2626",
                                                            marginTop: ".45rem",
                                                        }}
                                                    >
                                                        <i className="bi bi-exclamation-triangle" />
                                                        {" "}{flyerPhotosError}
                                                    </div>
                                                )}

                                            {!flyerPhotosLoading &&
                                                !flyerPhotosError &&
                                                flyerPhotos.length === 0 && (
                                                    <div
                                                        className="small"
                                                        style={{
                                                            color: "#d97706",
                                                            marginTop: ".45rem",
                                                            lineHeight: 1.5,
                                                        }}
                                                    >
                                                        <i className="bi bi-info-circle" />
                                                        {" "}No eligible photos are currently
                                                        available. Upload a photo to the Raw
                                                        Photo Library, confirm consent and
                                                        complete the privacy review before
                                                        using it in a flyer.
                                                    </div>
                                                )}

                                            {selectedFlyerPhoto && (
                                                <div
                                                    style={{
                                                        display: "flex",
                                                        gap: ".65rem",
                                                        alignItems: "center",
                                                        marginTop: ".65rem",
                                                        padding: ".55rem",
                                                        background: "rgba(8,145,178,.07)",
                                                        borderRadius: 8,
                                                    }}
                                                >
                                                    {getFlyerPhotoUrl(selectedFlyerPhoto) ? (
                                                        <img
                                                            src={getFlyerPhotoUrl(
                                                                selectedFlyerPhoto,
                                                            )!}
                                                            alt={getFlyerPhotoName(
                                                                selectedFlyerPhoto,
                                                            )}
                                                            style={{
                                                                width: 64,
                                                                height: 64,
                                                                objectFit: "cover",
                                                                borderRadius: 7,
                                                            }}
                                                        />
                                                    ) : (
                                                        <span
                                                            style={{
                                                                width: 64,
                                                                height: 64,
                                                                borderRadius: 7,
                                                                background: "rgba(8,145,178,.12)",
                                                                display: "inline-flex",
                                                                alignItems: "center",
                                                                justifyContent: "center",
                                                            }}
                                                        >
                                                            <i className="bi bi-image" />
                                                        </span>
                                                    )}

                                                    <div style={{ minWidth: 0 }}>
                                                        <div
                                                            style={{
                                                                fontWeight: 600,
                                                                fontSize: ".8rem",
                                                                overflowWrap: "anywhere",
                                                            }}
                                                        >
                                                            {getFlyerPhotoName(
                                                                selectedFlyerPhoto,
                                                            )}
                                                        </div>

                                                        <div className="muted small">
                                                            {formatCoreValue(
                                                                selectedFlyerPhoto.core_value,
                                                            )}
                                                        </div>

                                                        <div
                                                            className="small"
                                                            style={{ color: "#059669" }}
                                                        >
                                                            <i className="bi bi-check-circle" />
                                                            {" "}Selected as flyer source
                                                        </div>
                                                    </div>
                                                </div>
                                            )}

                                            <div
                                                className="muted small"
                                                style={{
                                                    marginTop: ".5rem",
                                                    fontSize: ".75rem",
                                                    lineHeight: 1.5,
                                                }}
                                            >
                                                Only photos approved by the backend's
                                                consent and privacy eligibility checks
                                                should appear here. Leaving the selector
                                                empty lets the backend choose an eligible
                                                photo automatically.
                                            </div>
                                        </div>
                                    )}

                                    {/* FLYER PURPOSE */}
                                    {imageKind === "flyer" && (
                                        <div style={{ marginBottom: ".7rem" }}>
                                            <label
                                                className="muted small"
                                                style={{
                                                    display: "block",
                                                    marginBottom: ".3rem",
                                                }}
                                            >
                                                What is this flyer for?
                                            </label>

                                            <select
                                                value={imagePurpose}
                                                onChange={(e) =>
                                                    changePurpose(
                                                        e.target.value as FlyerPurpose,
                                                    )
                                                }
                                                style={{ width: "100%" }}
                                            >
                                                {FLYER_PURPOSES.map((p) => (
                                                    <option key={p.id} value={p.id}>
                                                        {p.label} — {p.description}
                                                    </option>
                                                ))}
                                            </select>

                                            {activePurpose && (
                                                <div
                                                    className="muted small"
                                                    style={{
                                                        marginTop: ".3rem",
                                                        fontSize: ".75rem",
                                                    }}
                                                >
                                                    <i
                                                        className="bi bi-info-circle"
                                                        style={{ marginRight: ".25rem" }}
                                                    />
                                                    Sets the CTA, tone and default layout.
                                                    Override the layout below.
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* DESIGN / STYLE + ASPECT */}
                                    <div
                                        className="row"
                                        style={{
                                            gap: ".5rem",
                                            marginBottom: ".7rem",
                                            flexWrap: "wrap",
                                        }}
                                    >
                                        <select
                                            value={imageStyle}
                                            onChange={(e) =>
                                                setImageStyle(e.target.value)
                                            }
                                            style={{
                                                flex: "1 1 180px",
                                                minWidth: 160,
                                            }}
                                        >
                                            {(imageKind === "flyer"
                                                ? FLYER_DESIGNS
                                                : PHOTO_STYLES
                                            ).map((s) => (
                                                <option key={s.id} value={s.id}>
                                                    {s.label}
                                                </option>
                                            ))}
                                        </select>

                                        <select
                                            value={aspectRatio}
                                            onChange={(e) =>
                                                setAspectRatio(
                                                    e.target.value as AspectRatio,
                                                )
                                            }
                                            style={{ flex: "0 0 130px" }}
                                        >
                                            <option value="portrait">Portrait</option>
                                            <option value="square">Square</option>
                                            <option value="landscape">Landscape</option>
                                        </select>
                                    </div>

                                    {/* LOGO OPTION */}
                                    <label
                                        className="small"
                                        style={{
                                            display: "inline-flex",
                                            alignItems: "center",
                                            gap: ".4rem",
                                            marginBottom: ".7rem",
                                        }}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={addLogo}
                                            onChange={(e) =>
                                                setAddLogo(e.target.checked)
                                            }
                                        />
                                        Add Healing Hearts logo on the left side
                                    </label>

                                    {/* GENERATE */}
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
                                            onClick={generateImage}
                                            disabled={
                                                isBusy ||
                                                !imageDescriptionValid ||
                                                (imageKind === "flyer" &&
                                                    flyerPhotosLoading)
                                            }
                                            style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: ".35rem",
                                            }}
                                        >
                                            <i
                                                className={`bi ${generating
                                                    ? "bi-hourglass-split"
                                                    : "bi-magic"
                                                    }`}
                                            />

                                            {generating
                                                ? "Generating…"
                                                : `Generate ${imageKind}`}
                                        </button>

                                        <button
                                            type="button"
                                            className="btn-sm"
                                            onClick={shuffleDesign}
                                            disabled={isBusy}
                                            title="Pick a different layout variant"
                                            style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: ".35rem",
                                            }}
                                        >
                                            <i className="bi bi-shuffle" />
                                            Shuffle design
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* INSTAGRAM VALIDATION */}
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
                                Instagram requires an image. Please upload or
                                generate one to continue.
                            </div>
                        )}

                        {/* PLATFORMS */}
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
                                                    ? cur.filter((x) => x !== p)
                                                    : [...cur, p],
                                            )
                                        }
                                    />
                                ))}
                            </div>
                        </div>

                        {/* SCHEDULE */}
                        <div className="form-row">
                            <label>Schedule</label>

                            <input
                                type="datetime-local"
                                value={schedule}
                                onChange={(e) => setSchedule(e.target.value)}
                            />

                            <div
                                className="muted small"
                                style={{ marginTop: ".25rem" }}
                            >
                                Leave blank to save as draft. Setting a time
                                schedules the post for automatic publishing.
                            </div>
                        </div>

                        {/* SAVE / SCHEDULE BUTTON */}
                        <button
                            type="submit"
                            className="btn-primary"
                            disabled={!canSave}
                            style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: ".35rem",
                            }}
                        >
                            <i
                                className={`bi ${isBusy
                                    ? "bi-arrow-repeat ag-spin"
                                    : "bi-check2-circle"
                                    }`}
                            />

                            {isBusy
                                ? "Processing media…"
                                : schedule
                                    ? "Schedule post"
                                    : "Save draft"}
                        </button>
                    </form>
                </div>

                {/* PREVIEW CARD */}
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

            {/* POSTS CARD */}
            <div className="card mt-2">
                <div className="card-header">
                    <CardTitle
                        icon="bi-file-earmark-post"
                        color="#db2777"
                        soft="rgba(219,39,119,.12)"
                    >
                        Posts
                    </CardTitle>

                    <div
                        className="row"
                        style={{ gap: ".5rem", flexWrap: "wrap", alignItems: "center" }}
                    >
                        <span className="small muted">{posts.length} total</span>
                        {selectedPostIds.length > 0 && (
                            <button
                                type="button"
                                className="btn-sm"
                                onClick={deleteSelectedPosts}
                                disabled={bulkDeleting || loading}
                                style={{ background: "#dc2626", color: "#fff", borderColor: "#dc2626" }}
                            >
                                <i className={`bi ${bulkDeleting ? "bi-hourglass-split" : "bi-trash"}`} style={{ marginRight: ".3rem" }} />
                                {bulkDeleting ? "Deleting…" : `Delete selected (${selectedPostIds.length})`}
                            </button>
                        )}
                        <button
                            type="button"
                            className="btn-sm"
                            onClick={() => load()}
                            disabled={loading || bulkDeleting}
                        >
                            <i className="bi bi-arrow-clockwise" style={{ marginRight: ".3rem" }} />
                            Refresh
                        </button>
                    </div>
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
                                    <th style={{ width: 42 }}>
                                        <input
                                            type="checkbox"
                                            aria-label="Select all posts"
                                            checked={allPostsSelected}
                                            onChange={toggleSelectAllPosts}
                                            disabled={bulkDeleting || posts.length === 0}
                                        />
                                    </th>
                                    <th>Caption</th>
                                    <th>Platforms</th>
                                    <th>Status</th>
                                    <th>When</th>
                                    <th>Actions</th>
                                </tr>
                            </thead>

                            <tbody>
                                {posts.map((p) => (
                                    <tr key={p.id}>
                                        <td>
                                            <input
                                                type="checkbox"
                                                aria-label={`Select post ${p.id}`}
                                                checked={selectedPostIds.includes(p.id)}
                                                onChange={() => togglePostSelection(p.id)}
                                                disabled={bulkDeleting || deletingPostIds.includes(p.id)}
                                            />
                                        </td>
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
                                                    <span style={thumbPlaceholderStyle}>
                                                        <i className="bi bi-image" />
                                                    </span>
                                                )}

                                                <span>
                                                    {p.content.slice(0, 80)}
                                                    {p.content.length > 80 ? "…" : ""}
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
                                                                background: m.soft,
                                                                border: `1px solid ${m.color}33`,
                                                                display: "inline-flex",
                                                                alignItems: "center",
                                                                gap: ".25rem",
                                                            }}
                                                        >
                                                            <i className={`bi ${m.icon}`} />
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
                                                            marginRight: ".3rem",
                                                        }}
                                                    />
                                                    Published{" "}
                                                    {new Date(
                                                        p.published_at,
                                                    ).toLocaleString()}
                                                </span>
                                            ) : p.scheduled_for ? (
                                                <span>
                                                    <i
                                                        className="bi bi-clock"
                                                        style={{
                                                            color: "#2563eb",
                                                            marginRight: ".3rem",
                                                        }}
                                                    />
                                                    Scheduled{" "}
                                                    {new Date(
                                                        p.scheduled_for,
                                                    ).toLocaleString()}
                                                </span>
                                            ) : (
                                                <span>
                                                    <i
                                                        className="bi bi-pencil"
                                                        style={{ marginRight: ".3rem" }}
                                                    />
                                                    Created{" "}
                                                    {new Date(
                                                        p.created_at,
                                                    ).toLocaleDateString()}
                                                </span>
                                            )}
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className="btn-sm"
                                                onClick={() => deletePost(p.id)}
                                                disabled={bulkDeleting || deletingPostIds.includes(p.id)}
                                                title="Delete post"
                                                aria-label={`Delete post ${p.id}`}
                                                style={{ color: "#dc2626", borderColor: "#dc2626" }}
                                            >
                                                <i className={`bi ${deletingPostIds.includes(p.id) ? "bi-hourglass-split" : "bi-trash"}`} />
                                                {deletingPostIds.includes(p.id) ? " Deleting…" : " Delete"}
                                            </button>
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

// ─────────────────────────────────────────────────────────────────────────────
// PREVIEW SUBCOMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

function PostPreview({
    platforms,
    content,
    mediaUrl,
}: {
    platforms: string[];
    content: string;
    mediaUrl?: string | null;
}) {
    const [tab, setTab] = useState<string>(
        platforms[0] ?? "facebook",
    );

    useEffect(() => {
        if (!platforms.includes(tab)) {
            setTab(platforms[0] ?? "facebook");
        }
    }, [platforms, tab]);

    if (platforms.length === 0) {
        return (
            <div
                className="muted small"
                style={{ padding: "1.25rem 0" }}
            >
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
                                    background: isActive ? m.soft : "transparent",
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

                    <div className="muted small">
                        Just now · 🌐
                    </div>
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
                        height: "auto",
                        maxHeight: 600,
                        objectFit: "contain",
                        objectPosition: "center",
                        background: "#f3f4f6",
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

// ─────────────────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────────────────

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

const rawPhotoSelectorBox: CSSProperties = {
    marginBottom: ".85rem",
    padding: ".75rem",
    borderRadius: 10,
    background: "rgba(8,145,178,.055)",
    border: "1px solid rgba(8,145,178,.2)",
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
    width: "100%",
    borderRadius: 12,
    overflow: "hidden",
    border: "1px solid var(--line)",
    background: "#f3f4f6",
};

const mediaPreviewImg: CSSProperties = {
    display: "block",
    width: "100%",
    height: "auto",
    maxHeight: 600,
    objectFit: "contain",
    objectPosition: "center",
    background: "#f3f4f6",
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
