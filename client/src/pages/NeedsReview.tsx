
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Spinner } from "../components/Spinner";

interface PostMetadata {
    source?: string;
    photo_id?: string;
    program_area?: string;
    program_area_key?: string;
    theme?: string;
    event?: string | null;
    event_title?: string;
    [key: string]: unknown;
}

interface Post {
    id: string;
    content: string;
    platforms: string[];
    media_url: string | null;
    status: string;
    scheduled_for: string | null;
    published_at: string | null;
    created_at: string;
    external_ids?: PostMetadata | null;
}

/* ---------- DESIGN CONFIGURATION ---------- */

const COLORS = {
    amber: {
        color: "#d97706",
        soft: "rgba(217,119,6,.12)",
    },
    green: {
        color: "#059669",
        soft: "rgba(5,150,105,.12)",
    },
    red: {
        color: "#dc2626",
        soft: "rgba(220,38,38,.12)",
    },
    blue: {
        color: "#2563eb",
        soft: "rgba(37,99,235,.12)",
    },
    purple: {
        color: "#7c3aed",
        soft: "rgba(124,58,237,.12)",
    },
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
    const normalized = (status || "").toLowerCase();

    const color =
        normalized === "needs_review" || normalized === "pending"
            ? COLORS.amber
            : normalized === "approved" || normalized === "published"
                ? COLORS.green
                : normalized === "rejected" || normalized === "failed"
                    ? COLORS.red
                    : COLORS.blue;

    const label = normalized.replace(/_/g, " ");

    return (
        <span
            className="pill"
            style={{
                color: color.color,
                background: color.soft,
                border: `1px solid ${color.color}33`,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: ".35rem",
                textTransform: "capitalize",
            }}
        >
            <i
                className="bi bi-circle-fill"
                style={{ fontSize: ".45rem" }}
                aria-hidden="true"
            />
            {label}
        </span>
    );
}

function SectionTitle({
    icon,
    color,
    soft,
    children,
}: {
    icon: string;
    color: string;
    soft: string;
    children: React.ReactNode;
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
                size={30}
            />
            {children}
        </h3>
    );
}

/* ---------- MAIN COMPONENT ---------- */

export default function NeedsReview() {
    const { user } = useAuth();

    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [actionId, setActionId] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const isAdmin = user?.role === "admin";

    /* ---------- LOAD POSTS ---------- */

    const loadPosts = useCallback(async (refresh = false) => {
        try {
            setError("");

            if (refresh) {
                setRefreshing(true);
            } else {
                setLoading(true);
            }

            const data = await api.get<Post[]>(
                "/posts/needs-review"
            );

            setPosts(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(
                err?.message ||
                "Unable to load posts awaiting review."
            );
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        if (isAdmin) {
            loadPosts();
        } else {
            setLoading(false);
        }
    }, [isAdmin, loadPosts]);

    /* ---------- APPROVE POST ---------- */

    const approvePost = async (post: Post) => {
        if (!isAdmin || actionId) return;

        const confirmed = window.confirm(
            "Approve this post and send it to the publishing queue? " +
            "The existing scheduled date will be preserved when available."
        );

        if (!confirmed) return;

        try {
            setActionId(post.id);
            setError("");
            setSuccess("");

            await api.post(
                `/posts/${post.id}/approve`,
                {}
            );

            setSuccess(
                "Post approved successfully and added to the publishing queue."
            );

            await loadPosts(true);
        } catch (err: any) {
            setError(
                err?.message || "Could not approve this post."
            );
        } finally {
            setActionId(null);
        }
    };

    /* ---------- REJECT POST ---------- */

    const rejectPost = async (post: Post) => {
        if (!isAdmin || actionId) return;

        const confirmed = window.confirm(
            "Return this post to Drafts? It will not be published."
        );

        if (!confirmed) return;

        try {
            setActionId(post.id);
            setError("");
            setSuccess("");

            await api.post(
                `/posts/${post.id}/reject`,
                {}
            );

            setSuccess(
                "Post returned to Drafts successfully."
            );

            await loadPosts(true);
        } catch (err: any) {
            setError(
                err?.message || "Could not reject this post."
            );
        } finally {
            setActionId(null);
        }
    };

    /* ---------- HELPERS ---------- */

    const formatDate = (
        date: string | null | undefined
    ) => {
        if (!date) return "Not specified";

        const parsed = new Date(date);

        if (Number.isNaN(parsed.getTime())) {
            return "Unknown date";
        }

        return parsed.toLocaleString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    const getMetadataValue = (
        metadata: PostMetadata | null | undefined,
        key: string
    ): string | null => {
        const value = metadata?.[key];

        if (typeof value !== "string") {
            return null;
        }

        const trimmed = value.trim();

        return trimmed.length > 0 ? trimmed : null;
    };

    const getCalendarDetails = (post: Post) => {
        const metadata = post.external_ids;

        return {
            event:
                getMetadataValue(metadata, "event_title") ||
                getMetadataValue(metadata, "event"),

            programArea:
                getMetadataValue(metadata, "program_area"),

            theme:
                getMetadataValue(metadata, "theme"),

            source:
                getMetadataValue(metadata, "source"),
        };
    };

    /* ---------- ACCESS CONTROL ---------- */

    if (user && !isAdmin) {
        return (
            <div className="card" style={{ padding: "2.5rem 1.5rem" }}>
                <div
                    style={{
                        maxWidth: 500,
                        margin: "0 auto",
                        textAlign: "center",
                    }}
                >
                    <IconBadge
                        icon="bi-shield-lock-fill"
                        color={COLORS.amber.color}
                        soft={COLORS.amber.soft}
                        size={64}
                    />

                    <h2 style={{ marginTop: "1rem" }}>
                        Administrator Access Required
                    </h2>

                    <p className="muted" style={{ lineHeight: 1.7 }}>
                        You can manage your content in Content Studio.
                        Only administrators can approve or reject posts.
                    </p>
                </div>
            </div>
        );
    }

    /* ---------- SUMMARY ---------- */

    const pendingCount = posts.length;

    const facebookCount = posts.filter(
        post => post.platforms?.includes("facebook")
    ).length;

    const instagramCount = posts.filter(
        post => post.platforms?.includes("instagram")
    ).length;

    /* ---------- UI ---------- */

    return (
        <>
            {/* PAGE HEADER */}

            <div
                className="row"
                style={{
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "1rem",
                    marginBottom: "1.5rem",
                }}
            >
                <div>
                    <div
                        className="row"
                        style={{
                            gap: ".5rem",
                            marginBottom: ".5rem",
                        }}
                    >
                        <IconBadge
                            icon="bi-clipboard-check-fill"
                            color={COLORS.green.color}
                            soft={COLORS.green.soft}
                            size={34}
                        />

                        <span
                            className="small"
                            style={{
                                color: COLORS.green.color,
                                fontWeight: 700,
                            }}
                        >
                            HH Healing Hearts Inc.
                        </span>
                    </div>

                    <h2 style={{ margin: 0 }}>
                        Posts Needing Review
                    </h2>

                    <p className="muted" style={{ marginTop: ".5rem" }}>
                        Review and approve content before it is published
                        to your social media platforms.
                    </p>
                </div>

                <button
                    onClick={() => loadPosts(true)}
                    disabled={refreshing || loading}
                    className="btn btn-secondary"
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: ".5rem",
                    }}
                >
                    <i className={`bi ${refreshing
                        ? "bi-arrow-repeat"
                        : "bi-arrow-clockwise"}`}
                    />
                    {refreshing ? "Refreshing..." : "Refresh"}
                </button>
            </div>

            {/* KPI CARDS */}

            <div className="grid cols-3">
                <div
                    className="card stat"
                    style={{
                        borderTop: `3px solid ${COLORS.amber.color}`,
                        display: "flex",
                        alignItems: "center",
                        gap: ".75rem",
                    }}
                >
                    <IconBadge
                        icon="bi-hourglass-split"
                        color={COLORS.amber.color}
                        soft={COLORS.amber.soft}
                    />

                    <div style={{ minWidth: 0 }}>
                        <span className="label">
                            Awaiting approval
                        </span>

                        <div
                            className="value"
                            style={{ color: COLORS.amber.color }}
                        >
                            {pendingCount.toLocaleString()}
                        </div>
                    </div>
                </div>

                <div
                    className="card stat"
                    style={{
                        borderTop: `3px solid ${COLORS.blue.color}`,
                        display: "flex",
                        alignItems: "center",
                        gap: ".75rem",
                    }}
                >
                    <IconBadge
                        icon="bi-facebook"
                        color={COLORS.blue.color}
                        soft={COLORS.blue.soft}
                    />

                    <div style={{ minWidth: 0 }}>
                        <span className="label">
                            Facebook posts
                        </span>

                        <div
                            className="value"
                            style={{ color: COLORS.blue.color }}
                        >
                            {facebookCount.toLocaleString()}
                        </div>
                    </div>
                </div>

                <div
                    className="card stat"
                    style={{
                        borderTop: `3px solid ${COLORS.purple.color}`,
                        display: "flex",
                        alignItems: "center",
                        gap: ".75rem",
                    }}
                >
                    <IconBadge
                        icon="bi-instagram"
                        color={COLORS.purple.color}
                        soft={COLORS.purple.soft}
                    />

                    <div style={{ minWidth: 0 }}>
                        <span className="label">
                            Instagram posts
                        </span>

                        <div
                            className="value"
                            style={{ color: COLORS.purple.color }}
                        >
                            {instagramCount.toLocaleString()}
                        </div>
                    </div>
                </div>
            </div>

            {/* REVIEW INFORMATION */}

            <div className="card mt-2">
                <div className="card-header">
                    <SectionTitle
                        icon="bi-shield-check"
                        color={COLORS.green.color}
                        soft={COLORS.green.soft}
                    >
                        Review permissions
                    </SectionTitle>

                    <StatusPill status="Administrator" />
                </div>

                <div
                    className="grid cols-2"
                    style={{ gap: "1rem" }}
                >
                    <div>
                        <span className="label">
                            Current user role
                        </span>

                        <div
                            style={{
                                fontWeight: 700,
                                marginTop: ".4rem",
                                textTransform: "capitalize",
                            }}
                        >
                            {user?.role || "Unknown"}
                        </div>
                    </div>

                    <div>
                        <span className="label">
                            Approval permissions
                        </span>

                        <div
                            style={{
                                fontWeight: 600,
                                color: COLORS.green.color,
                                marginTop: ".4rem",
                            }}
                        >
                            <i className="bi bi-check-circle-fill" />
                            {" "}Approve and reject posts
                        </div>
                    </div>
                </div>
            </div>

            {/* SUCCESS MESSAGE */}

            {success && (
                <div
                    className="card mt-2"
                    style={{
                        borderLeft: `4px solid ${COLORS.green.color}`,
                        color: COLORS.green.color,
                    }}
                >
                    <div className="row" style={{ gap: ".6rem" }}>
                        <i className="bi bi-check-circle-fill" />
                        <span>{success}</span>
                    </div>
                </div>
            )}

            {/* ERROR MESSAGE */}

            {error && (
                <div
                    className="card mt-2"
                    style={{
                        borderLeft: `4px solid ${COLORS.red.color}`,
                        color: COLORS.red.color,
                    }}
                >
                    <div className="row" style={{ gap: ".6rem" }}>
                        <i className="bi bi-exclamation-triangle-fill" />
                        <span>{error}</span>
                    </div>
                </div>
            )}

            {/* POSTS SECTION */}

            <div className="card mt-2">
                <div className="card-header">
                    <SectionTitle
                        icon="bi-file-earmark-check-fill"
                        color={COLORS.blue.color}
                        soft={COLORS.blue.soft}
                    >
                        Pending Posts
                    </SectionTitle>

                    <span className="pill">
                        {pendingCount} {pendingCount === 1 ? "post" : "posts"}
                    </span>
                </div>

                {/* LOADING */}

                {loading && (
                    <div style={{ padding: "2.5rem 0", textAlign: "center" }}>
                        <Spinner />

                        <p className="muted small" style={{ marginTop: "1rem" }}>
                            Loading posts awaiting review...
                        </p>
                    </div>
                )}

                {/* EMPTY STATE */}

                {!loading && posts.length === 0 && !error && (
                    <div
                        style={{
                            textAlign: "center",
                            padding: "3rem 1rem",
                        }}
                    >
                        <IconBadge
                            icon="bi-check-circle-fill"
                            color={COLORS.green.color}
                            soft={COLORS.green.soft}
                            size={64}
                        />

                        <h3 style={{ marginTop: "1rem" }}>
                            All Caught Up!
                        </h3>

                        <p className="muted">
                            There are currently no posts waiting for approval.
                        </p>

                        <p className="muted small">
                            New content submitted for review will appear here.
                        </p>
                    </div>
                )}

                {/* POST LIST */}

                {!loading && posts.length > 0 && (
                    <div
                        style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "1rem",
                        }}
                    >
                        {posts.map((post) => {
                            const calendar = getCalendarDetails(post);
                            const isProcessing = actionId === post.id;

                            return (
                                <article
                                    key={post.id}
                                    className="card"
                                    style={{
                                        border: "1px solid var(--line)",
                                        boxShadow: "none",
                                        overflow: "hidden",
                                    }}
                                >
                                    <div style={{ padding: "1.25rem" }}>

                                        {/* POST HEADER */}

                                        <div
                                            className="row"
                                            style={{
                                                justifyContent: "space-between",
                                                flexWrap: "wrap",
                                                gap: ".75rem",
                                                marginBottom: "1rem",
                                            }}
                                        >
                                            <div
                                                className="row"
                                                style={{
                                                    gap: ".65rem",
                                                    flexWrap: "wrap",
                                                }}
                                            >
                                                <StatusPill status="needs_review" />

                                                <span className="muted small">
                                                    ID: {post.id.slice(0, 8)}
                                                </span>
                                            </div>

                                            <span className="muted small">
                                                <i className="bi bi-calendar3" />
                                                {" "}Submitted {formatDate(post.created_at)}
                                            </span>
                                        </div>

                                        {/* PLATFORMS */}

                                        <div
                                            className="row"
                                            style={{
                                                gap: ".5rem",
                                                flexWrap: "wrap",
                                                marginBottom: "1rem",
                                            }}
                                        >
                                            {post.platforms?.map((platform) => {
                                                const facebook = platform === "facebook";

                                                const color = facebook
                                                    ? COLORS.blue
                                                    : COLORS.purple;

                                                return (
                                                    <span
                                                        key={platform}
                                                        className="pill"
                                                        style={{
                                                            background: color.soft,
                                                            color: color.color,
                                                            border: `1px solid ${color.color}33`,
                                                            display: "inline-flex",
                                                            alignItems: "center",
                                                            gap: ".4rem",
                                                        }}
                                                    >
                                                        <i className={`bi ${facebook
                                                            ? "bi-facebook"
                                                            : platform === "instagram"
                                                                ? "bi-instagram"
                                                                : "bi-globe"}`}
                                                        />
                                                        {platform}
                                                    </span>
                                                );
                                            })}
                                        </div>

                                        {/* CALENDAR INFORMATION */}

                                        {(calendar.event ||
                                            calendar.programArea ||
                                            calendar.theme ||
                                            post.scheduled_for) && (
                                                <div
                                                    style={{
                                                        background: "var(--surface)",
                                                        border: "1px solid var(--line)",
                                                        borderRadius: "12px",
                                                        padding: "1rem",
                                                        marginBottom: "1rem",
                                                    }}
                                                >
                                                    <div style={{ marginBottom: "1rem" }}>
                                                        <SectionTitle
                                                            icon="bi-calendar-event-fill"
                                                            color={COLORS.green.color}
                                                            soft={COLORS.green.soft}
                                                        >
                                                            Calendar Information
                                                        </SectionTitle>
                                                    </div>

                                                    <div className="grid cols-2">
                                                        {calendar.event && (
                                                            <div>
                                                                <span className="label">
                                                                    Event
                                                                </span>

                                                                <div style={{ fontWeight: 600, marginTop: ".35rem" }}>
                                                                    {calendar.event}
                                                                </div>
                                                            </div>
                                                        )}

                                                        {calendar.programArea && (
                                                            <div>
                                                                <span className="label">
                                                                    Program Area
                                                                </span>

                                                                <div style={{ fontWeight: 600, marginTop: ".35rem" }}>
                                                                    {calendar.programArea}
                                                                </div>
                                                            </div>
                                                        )}

                                                        {calendar.theme && (
                                                            <div>
                                                                <span className="label">
                                                                    Theme
                                                                </span>

                                                                <div style={{ fontWeight: 600, marginTop: ".35rem" }}>
                                                                    {calendar.theme}
                                                                </div>
                                                            </div>
                                                        )}

                                                        {post.scheduled_for && (
                                                            <div>
                                                                <span className="label">
                                                                    Planned Publishing Date
                                                                </span>

                                                                <div style={{ fontWeight: 600, marginTop: ".35rem" }}>
                                                                    {formatDate(post.scheduled_for)}
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>

                                                    {calendar.source && (
                                                        <p
                                                            className="muted small"
                                                            style={{
                                                                marginTop: "1rem",
                                                                borderTop: "1px solid var(--line)",
                                                                paddingTop: ".75rem",
                                                            }}
                                                        >
                                                            <strong>Source:</strong> {calendar.source}
                                                        </p>
                                                    )}
                                                </div>
                                            )}

                                        {/* POST CONTENT */}

                                        <div
                                            style={{
                                                border: "1px solid var(--line)",
                                                borderRadius: "12px",
                                                padding: "1rem",
                                                marginBottom: "1rem",
                                            }}
                                        >
                                            <div
                                                className="row"
                                                style={{
                                                    gap: ".5rem",
                                                    marginBottom: ".75rem",
                                                }}
                                            >
                                                <IconBadge
                                                    icon="bi-file-text-fill"
                                                    color={COLORS.blue.color}
                                                    soft={COLORS.blue.soft}
                                                    size={28}
                                                />

                                                <strong>Post Content</strong>
                                            </div>

                                            <p
                                                style={{
                                                    whiteSpace: "pre-wrap",
                                                    lineHeight: 1.75,
                                                    overflowWrap: "anywhere",
                                                    margin: 0,
                                                }}
                                            >
                                                {post.content}
                                            </p>
                                        </div>

                                        {/* MEDIA PREVIEW */}

                                        {post.media_url && (
                                            <div style={{ marginBottom: "1rem" }}>
                                                <div
                                                    className="row"
                                                    style={{
                                                        gap: ".5rem",
                                                        marginBottom: ".75rem",
                                                    }}
                                                >
                                                    <IconBadge
                                                        icon="bi-image-fill"
                                                        color={COLORS.purple.color}
                                                        soft={COLORS.purple.soft}
                                                        size={28}
                                                    />

                                                    <strong>Attached Media</strong>
                                                </div>

                                                <a
                                                    href={post.media_url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    style={{
                                                        display: "inline-block",
                                                        maxWidth: "100%",
                                                    }}
                                                >
                                                    <img
                                                        src={post.media_url}
                                                        alt="Post attachment preview"
                                                        style={{
                                                            display: "block",
                                                            maxHeight: 320,
                                                            maxWidth: "100%",
                                                            borderRadius: "12px",
                                                            border: "1px solid var(--line)",
                                                            objectFit: "contain",
                                                        }}
                                                    />
                                                </a>
                                            </div>
                                        )}

                                        {/* REVIEW ACTIONS */}

                                        <div
                                            style={{
                                                borderTop: "1px solid var(--line)",
                                                paddingTop: "1rem",
                                                marginTop: "1rem",
                                            }}
                                        >
                                            <div
                                                className="grid cols-2"
                                                style={{ gap: ".75rem" }}
                                            >
                                                <button
                                                    onClick={() => approvePost(post)}
                                                    disabled={!isAdmin || !!actionId}
                                                    className="btn btn-primary"
                                                    style={{
                                                        display: "inline-flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                        gap: ".5rem",
                                                        opacity: actionId && !isProcessing ? 0.5 : 1,
                                                    }}
                                                >
                                                    <i className={`bi ${isProcessing
                                                        ? "bi-arrow-repeat"
                                                        : "bi-check-circle-fill"}`}
                                                    />

                                                    {isProcessing
                                                        ? "Processing..."
                                                        : "Approve & Publish"}
                                                </button>

                                                <button
                                                    onClick={() => rejectPost(post)}
                                                    disabled={!isAdmin || !!actionId}
                                                    className="btn btn-secondary"
                                                    style={{
                                                        color: COLORS.red.color,
                                                        border: `1px solid ${COLORS.red.color}55`,
                                                        display: "inline-flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                        gap: ".5rem",
                                                        opacity: actionId && !isProcessing ? 0.5 : 1,
                                                    }}
                                                >
                                                    <i className="bi bi-x-circle-fill" />

                                                    Reject / Return to Drafts
                                                </button>
                                            </div>

                                            {!isAdmin && (
                                                <p className="muted small" style={{ marginTop: ".75rem" }}>
                                                    Only administrators can approve or reject posts.
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* FOOTER */}

            <div
                className="muted small"
                style={{
                    textAlign: "center",
                    padding: "1.5rem 0 .5rem",
                }}
            >
                HH Healing Hearts Inc. — Touching Hearts. Transforming Lives. Restoring Hope.
            </div>
        </>
    );
}
