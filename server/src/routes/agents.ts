import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { aiEnabled, analyticsInsight, draftPost } from "../lib/ai.js";
import { classifyComment, shouldEscalate } from "../lib/classify.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const agentsRouter = Router();

agentsRouter.get("/", requireAuth, async (_req, res) => {
    const { data, error } = await supabaseAdmin.from("agents").select("*").order("id");
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

agentsRouter.patch("/:id", requireAuth, requireRole("admin"), async (req, res) => {
    const allowed = ["enabled", "mode"];
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
    const { data, error } = await supabaseAdmin
        .from("agents").update(patch).eq("id", req.params.id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    await logActivity(req.user!.display_name || "user", req.user!.role, `Updated ${req.params.id} agent`, "agents");
    res.json(data);
});

// --- Content Creator Agent ---
agentsRouter.post("/content/draft", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { theme, tone } = req.body || {};
    if (!theme) return res.status(400).json({ error: "theme required" });
    if (!aiEnabled()) {
        return res.json({
            content: `We are grateful for our community. ${theme}\n\n#HealingHearts #Hope`,
            note: "AI provider not configured — fallback template used.",
        });
    }
    try {
        const content = await draftPost(theme, tone);
        res.json({ content });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

// --- Automatic Publishing Agent (run now) ---
agentsRouter.post("/publishing/run", requireAuth, requireRole("admin", "editor"), async (_req, res) => {
    const { data: settings } = await supabaseAdmin.from("settings").select("*").eq("id", 1).single();
    if (settings?.emergency_stop) return res.status(423).json({ error: "Emergency stop is ON. Publishing disabled." });
    if (!settings?.auto_publish) return res.status(409).json({ error: "Auto-publish is OFF in Settings." });

    const { data: agent } = await supabaseAdmin.from("agents").select("enabled").eq("id", "publishing").single();
    if (!agent?.enabled) return res.status(409).json({ error: "Publishing agent disabled." });

    const { data: due } = await supabaseAdmin
        .from("posts")
        .select("*")
        .eq("status", "scheduled")
        .lte("scheduled_for", new Date().toISOString())
        .order("scheduled_for");

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const post of due ?? []) {
        // Mark publishing
        await supabaseAdmin.from("posts").update({ status: "publishing" }).eq("id", post.id);
        try {
            const { publishToFacebook, publishToInstagram } = await import("../lib/meta.js");
            for (const platform of post.platforms as string[]) {
                if (platform === "facebook") await publishToFacebook(post.content);
                if (platform === "instagram") await publishToInstagram(post.content, post.media_url);
            }
            await supabaseAdmin.from("posts").update({
                status: "published", published_at: new Date().toISOString(),
            }).eq("id", post.id);
            results.push({ id: post.id, ok: true });
        } catch (e: any) {
            await supabaseAdmin.from("posts").update({ status: "failed" }).eq("id", post.id);
            results.push({ id: post.id, ok: false, error: e.message });
        }
    }

    await supabaseAdmin.from("agents").update({
        tasks_today: (agent as any).tasks_today + results.filter((r) => r.ok).length,
        last_run_at: new Date().toISOString(),
    }).eq("id", "publishing");

    await logActivity(_req.user!.display_name || "user", _req.user!.role, "Ran publishing agent", "agents");
    res.json({ processed: results.length, results });
});

// --- Engagement Agent (classify + auto-reply routine comments) ---
agentsRouter.post("/engagement/run", requireAuth, requireRole("admin", "editor"), async (_req, res) => {
    const { data: settings } = await supabaseAdmin.from("settings").select("*").eq("id", 1).single();
    if (!settings?.auto_reply) return res.status(409).json({ error: "Auto-reply is OFF." });

    const { data: comments } = await supabaseAdmin.from("comments").select("*").eq("status", "new");
    const results: Array<{ id: string; action: string }> = [];

    for (const c of comments ?? []) {
        const category = classifyComment(c.message);
        const escalate = shouldEscalate(category) || settings.emergency_stop;
        if (escalate) {
            await supabaseAdmin.from("comments").update({
                status: "escalated", category, assigned_to: "Alex Admin",
            }).eq("id", c.id);
            results.push({ id: c.id, action: "escalated" });
            continue;
        }
        // Routine: if AI available, draft and store suggestion
        try {
            const { draftReply } = await import("../lib/ai.js");
            const reply = aiEnabled() ? await draftReply(c.message, category) : "Thank you so much! 💛";
            await supabaseAdmin.from("comments").update({
                status: "auto_replied", category, reply,
            }).eq("id", c.id);
            results.push({ id: c.id, action: "auto_replied" });
        } catch {
            results.push({ id: c.id, action: "skipped" });
        }
    }

    await logActivity(_req.user!.display_name || "user", _req.user!.role, "Ran engagement agent", "agents");
    res.json({ processed: results.length, results });
});

// --- Analytics Agent ---
agentsRouter.post("/analytics/insight", requireAuth, requireRole("admin", "editor"), async (_req, res) => {
    const { data: posts } = await supabaseAdmin.from("posts").select("metrics, platforms, status");
    const { data: accounts } = await supabaseAdmin.from("accounts").select("platform, followers");
    if (!aiEnabled()) {
        return res.json({
            insight: "• Post 3–5x/week to keep reach warm.\n• Reuse top-performing formats from the last 30 days.\n• Follow up on escalated comments within 24h.",
            note: "AI provider not configured — fallback used.",
        });
    }
    try {
        const insight = await analyticsInsight({
            posts: posts ?? [],
            accounts: accounts ?? [],
        });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});