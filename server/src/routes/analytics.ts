import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth } from "../middleware/auth.js";

export const analyticsRouter = Router();

analyticsRouter.get("/overview", requireAuth, async (_req, res) => {
    const [{ data: posts }, { data: accounts }, { data: comments }, { data: agents }] = await Promise.all([
        supabaseAdmin.from("posts").select("*"),
        supabaseAdmin.from("accounts").select("*"),
        supabaseAdmin.from("comments").select("*"),
        supabaseAdmin.from("agents").select("*"),
    ]);

    const published = (posts ?? []).filter((p) => p.status === "published");
    const totalReach = published.reduce((sum, p: any) => sum + (p.metrics?.reach || 0), 0);
    const totalEngagement = published.reduce(
        (sum, p: any) => sum + (p.metrics?.likes || 0) + (p.metrics?.comments || 0) + (p.metrics?.shares || 0),
        0
    );
    const totalImpressions = published.reduce((sum, p: any) => sum + (p.metrics?.impressions || 0), 0);
    const followers = (accounts ?? []).reduce((sum, a: any) => sum + (a.followers || 0), 0);

    res.json({
        kpis: {
            followers,
            reach: totalReach,
            engagement: totalEngagement,
            impressions: totalImpressions,
            engagementRate: totalImpressions ? +(totalEngagement / totalImpressions * 100).toFixed(2) : 0,
        },
        postsByStatus: countBy(posts ?? [], "status"),
        commentsByStatus: countBy(comments ?? [], "status"),
        commentsByCategory: countBy(comments ?? [], "category"),
        accounts,
        agents,
        recent: published.slice(0, 5),
    });
});

function countBy(arr: any[], key: string) {
    return arr.reduce<Record<string, number>>((acc, item) => {
        const k = item[key] ?? "unknown";
        acc[k] = (acc[k] ?? 0) + 1;
        return acc;
    }, {});
}