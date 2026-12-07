
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Post {
    id: string;
    content: string;
    platforms: string[];
    media_url: string | null;
    status: string;
    scheduled_for: string | null;
    published_at: string | null;
    created_at: string;
}

export default function NeedsReview() {
    const { user } = useAuth();

    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [actionId, setActionId] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const isAdmin = user?.role === "admin";

    const loadPosts = useCallback(async (refresh = false) => {
        try {
            setError("");

            if (refresh) {
                setRefreshing(true);
            } else {
                setLoading(true);
            }

            const data = await api.get<Post[]>(
                "/posts?status=needs_review"
            );

            setPosts(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(
                err?.message || "Unable to load posts awaiting review."
            );
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        loadPosts();
    }, [loadPosts]);

    const approvePost = async (post: Post) => {
        if (!isAdmin) return;

        const confirmed = window.confirm(
            "Approve this post and send it to the publishing queue? " +
            "It will be published to its selected platforms."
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

    const rejectPost = async (post: Post) => {
        if (!isAdmin) return;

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

            setSuccess("Post returned to Drafts successfully.");

            await loadPosts(true);
        } catch (err: any) {
            setError(
                err?.message || "Could not reject this post."
            );
        } finally {
            setActionId(null);
        }
    };

    const formatDate = (date: string) => {
        if (!date) return "Unknown date";

        return new Date(date).toLocaleString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    if (user && !isAdmin) {
        return (
            <div className="p-6">
                <div className="max-w-2xl mx-auto mt-12 bg-white border border-gray-200 rounded-2xl p-8 text-center shadow-sm">
                    <div className="text-5xl mb-4">🔒</div>

                    <h1 className="text-2xl font-bold text-gray-900">
                        Administrator Access Required
                    </h1>

                    <p className="text-gray-500 mt-3">
                        You can view your content in Content Studio.
                        Only administrators can approve or reject posts.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="p-4 md:p-8 space-y-6">

            {/* HEADER */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-2">
                        <span className="text-2xl">📝</span>

                        <span className="text-sm font-semibold text-emerald-700">
                            HH Healing Hearts Inc.
                        </span>
                    </div>

                    <h1 className="text-2xl md:text-3xl font-bold text-gray-900">
                        Post Needs Review
                    </h1>

                    <p className="text-gray-500 mt-2">
                        Review and approve content before it is published
                        to your social media platforms.
                    </p>
                </div>

                <button
                    onClick={() => loadPosts(true)}
                    disabled={refreshing || loading}
                    className="px-5 py-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 font-semibold disabled:opacity-50"
                >
                    {refreshing ? "Refreshing..." : "↻ Refresh"}
                </button>
            </div>

            {/* SUMMARY */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                    <p className="text-sm text-gray-500">
                        Awaiting approval
                    </p>

                    <h2 className="text-3xl font-bold text-amber-600 mt-2">
                        {posts.length}
                    </h2>

                    <p className="text-xs text-gray-400 mt-2">
                        Posts waiting for administrator review
                    </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                    <p className="text-sm text-gray-500">
                        Your role
                    </p>

                    <h2 className="text-xl font-bold text-emerald-700 mt-2 capitalize">
                        {user?.role || "Unknown"}
                    </h2>

                    <p className="text-xs text-gray-400 mt-2">
                        Approval permissions are administrator-only
                    </p>
                </div>
            </div>

            {/* SUCCESS MESSAGE */}
            {success && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-4">
                    ✓ {success}
                </div>
            )}

            {/* ERROR MESSAGE */}
            {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4">
                    {error}
                </div>
            )}

            {/* LOADING */}
            {loading && (
                <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center">
                    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-emerald-600 mx-auto mb-4" />

                    <p className="text-gray-500">
                        Loading posts awaiting review...
                    </p>
                </div>
            )}

            {/* EMPTY STATE */}
            {!loading && posts.length === 0 && (
                <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center">
                    <div className="text-6xl mb-4">🎉</div>

                    <h2 className="text-xl font-bold text-gray-900">
                        No Posts Awaiting Review
                    </h2>

                    <p className="text-gray-500 mt-2 max-w-md mx-auto">
                        There are currently no posts waiting for approval.
                        New content submitted for review will appear here.
                    </p>
                </div>
            )}

            {/* POST LIST */}
            {!loading && posts.length > 0 && (
                <div className="space-y-5">
                    {posts.map((post) => (
                        <article
                            key={post.id}
                            className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden"
                        >
                            <div className="p-5 md:p-6">

                                {/* POST HEADER */}
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                                    <div className="flex items-center gap-3">
                                        <span className="bg-amber-100 text-amber-800 text-xs font-bold px-3 py-1.5 rounded-full">
                                            NEEDS REVIEW
                                        </span>

                                        <span className="text-xs text-gray-400">
                                            ID: {post.id.slice(0, 8)}
                                        </span>
                                    </div>

                                    <span className="text-xs text-gray-500">
                                        Submitted {formatDate(post.created_at)}
                                    </span>
                                </div>

                                {/* PLATFORM BADGES */}
                                <div className="flex flex-wrap gap-2 mb-4">
                                    {post.platforms?.map((platform) => (
                                        <span
                                            key={platform}
                                            className="px-3 py-1 rounded-lg bg-gray-100 text-gray-700 text-sm font-medium capitalize"
                                        >
                                            {platform === "facebook"
                                                ? "📘 Facebook"
                                                : platform === "instagram"
                                                    ? "📸 Instagram"
                                                    : platform}
                                        </span>
                                    ))}
                                </div>

                                {/* POST CONTENT */}
                                <div className="bg-gray-50 border border-gray-100 rounded-xl p-4">
                                    <h3 className="text-sm font-semibold text-gray-700 mb-2">
                                        Post Content
                                    </h3>

                                    <p className="text-gray-800 whitespace-pre-wrap leading-relaxed break-words">
                                        {post.content}
                                    </p>
                                </div>

                                {/* MEDIA PREVIEW */}
                                {post.media_url && (
                                    <div className="mt-4">
                                        <h3 className="text-sm font-semibold text-gray-700 mb-2">
                                            Attached Media
                                        </h3>

                                        <a
                                            href={post.media_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-block"
                                        >
                                            <img
                                                src={post.media_url}
                                                alt="Post attachment preview"
                                                className="max-h-72 max-w-full rounded-xl border border-gray-200 object-contain"
                                            />
                                        </a>
                                    </div>
                                )}

                                {/* APPROVAL ACTIONS */}
                                <div className="flex flex-col sm:flex-row gap-3 mt-6 pt-5 border-t border-gray-100">
                                    <button
                                        onClick={() => approvePost(post)}
                                        disabled={!isAdmin || actionId === post.id}
                                        className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 px-5 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {actionId === post.id
                                            ? "Processing..."
                                            : "✓ Approve & Publish"}
                                    </button>

                                    <button
                                        onClick={() => rejectPost(post)}
                                        disabled={!isAdmin || actionId === post.id}
                                        className="flex-1 bg-white border border-red-200 hover:bg-red-50 text-red-700 font-semibold py-3 px-5 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        ✕ Reject / Return to Drafts
                                    </button>
                                </div>

                                {!isAdmin && (
                                    <p className="text-xs text-gray-400 mt-3">
                                        Only administrators can approve or reject posts.
                                    </p>
                                )}
                            </div>
                        </article>
                    ))}
                </div>
            )}

            {/* FOOTER */}
            <div className="text-center text-xs text-gray-400 pt-4">
                HH Healing Hearts Inc. — Touching Hearts. Transforming Lives. Restoring Hope.
            </div>
        </div>
    );
}
