
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import {
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const analyticsRouter = Router();

analyticsRouter.get(
    "/overview",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (req, res) => {
        try {
            const isAdmin = req.user?.role === "admin";

            const [
                { data: posts, error: postsError },
                { data: accounts, error: accountsError },
                { data: comments, error: commentsError },
                agentsResult,
            ] = await Promise.all([
                supabaseAdmin
                    .from("posts")
                    .select("*"),

                supabaseAdmin
                    .from("accounts")
                    .select(`
                        id,
                        platform,
                        status,
                        name,
                        handle,
                        followers,
                        publishing_enabled,
                        last_synced_at
                    `),

                supabaseAdmin
                    .from("comments")
                    .select("status, category"),

                isAdmin
                    ? supabaseAdmin
                        .from("agents")
                        .select("*")
                    : Promise.resolve({
                        data: [],
                        error: null,
                    }),
            ]);

            if (postsError || accountsError || commentsError || agentsResult.error) {
                console.error("[ANALYTICS ERROR]", {
                    posts: postsError?.message,
                    accounts: accountsError?.message,
                    comments: commentsError?.message,
                    agents: agentsResult.error?.message,
                });

                return res.status(500).json({
                    error: "Unable to retrieve analytics data.",
                });
            }

            const allPosts = posts ?? [];
            const allAccounts = accounts ?? [];
            const allComments = comments ?? [];
            const allAgents = agentsResult.data ?? [];

            const published = allPosts.filter(
                (post) => post.status === "published"
            );

            const totalReach = published.reduce(
                (sum, post: any) =>
                    sum + (Number(post.metrics?.reach) || 0),
                0
            );

            const totalEngagement = published.reduce(
                (sum, post: any) =>
                    sum +
                    (Number(post.metrics?.likes) || 0) +
                    (Number(post.metrics?.comments) || 0) +
                    (Number(post.metrics?.shares) || 0),
                0
            );

            const totalImpressions = published.reduce(
                (sum, post: any) =>
                    sum + (Number(post.metrics?.impressions) || 0),
                0
            );

            const followers = allAccounts.reduce(
                (sum, account: any) =>
                    sum + (Number(account.followers) || 0),
                0
            );

            // Return only information needed for the analytics dashboard.
            // Published posts may be displayed; private fields are excluded.
            const recent = published.slice(0, 5).map((post: any) => ({
                id: post.id,
                title: post.title,
                content: post.content,
                platform: post.platform,
                status: post.status,
                published_at: post.published_at,
                metrics: {
                    reach: Number(post.metrics?.reach) || 0,
                    impressions: Number(post.metrics?.impressions) || 0,
                    likes: Number(post.metrics?.likes) || 0,
                    comments: Number(post.metrics?.comments) || 0,
                    shares: Number(post.metrics?.shares) || 0,
                },
            }));

            return res.json({
                kpis: {
                    followers,
                    reach: totalReach,
                    engagement: totalEngagement,
                    impressions: totalImpressions,
                    engagementRate: totalImpressions
                        ? +(
                            totalEngagement /
                            totalImpressions *
                            100
                        ).toFixed(2)
                        : 0,
                },

                postsByStatus: countBy(allPosts, "status"),
                commentsByStatus: countBy(allComments, "status"),
                commentsByCategory: countBy(allComments, "category"),

                accounts: allAccounts,

                // Agent configuration is visible to Admins only.
                agents: isAdmin ? allAgents : [],

                recent,
            });
        } catch (error: any) {
            console.error("[ANALYTICS FATAL ERROR]", error);

            return res.status(500).json({
                error: "An unexpected analytics error occurred.",
            });
        }
    }
);

function countBy(arr: any[], key: string) {
    return arr.reduce<Record<string, number>>((acc, item) => {
        const value = item[key] ?? "unknown";
        acc[value] = (acc[value] ?? 0) + 1;
        return acc;
    }, {});
}
