import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { aiEnabled, analyticsInsight, draftPost } from "../lib/ai.js";
import { generateImageAndStore, imageGenEnabled } from "../lib/ai-image.js";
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

// --- Content Creator Agent (draft text + optionally an image) ---
agentsRouter.post("/content/draft", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { theme, tone, platforms, with_image } = req.body || {};
    if (!theme) return res.status(400).json({ error: "theme required" });

    // 1) Draft the caption
    let content: string;
    let draftNote: string | undefined;
    if (!aiEnabled()) {
        content = `We are grateful for our community. ${theme}\n\n#HealingHearts #Hope`;
        draftNote = "AI provider not configured — fallback template used.";
    } else {
        try {
            content = await draftPost(theme, tone);
        } catch (e: any) {
            return res.status(502).json({ error: e.message });
        }
    }

    // 2) Optionally generate a matching image
    let media_url: string | null = null;
    let imageNote: string | undefined;
    if (with_image) {
        if (!imageGenEnabled()) {
            imageNote = "Image generation not configured (OPENAI_API_KEY missing).";
        } else {
            const platformList = Array.isArray(platforms) && platforms.length
                ? platforms.join(" and ")
                : "social media";
            try {
                media_url = await generateImageAndStore({
                    prompt: [
                        `A warm, on-brand photo illustration for a social post`,
                        `about: ${theme}.`,
                        `Purpose: capture attention on ${platformList}.`,
                        `Style: clean, contemporary, natural lighting, photorealistic, no text overlays.`,
                    ].join(" "),
                    size: "1024x1024",
                });
            } catch (e: any) {
                imageNote = `Image generation failed: ${e.message}`;
            }
        }
    }

    const out: Record<string, unknown> = { content };
    if (media_url) out.media_url = media_url;
    const notes = [draftNote, imageNote].filter(Boolean);
    if (notes.length) out.note = notes.join(" ");
    res.json(out);
});

// --- Standalone image generation (used by "AI image" button in Compose) ---
agentsRouter.post("/content/image", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { theme, prompt, style, size, quality } = req.body || {};
    if (!imageGenEnabled()) {
        return res.status(409).json({ error: "Image generation is not configured (OPENAI_API_KEY missing)." });
    }
    const finalPrompt = (prompt || theme || "").trim();
    if (!finalPrompt) {
        return res.status(400).json({ error: "theme or prompt required" });
    }
    try {
        const media_url = await generateImageAndStore({
            prompt: finalPrompt,
            style,
            size: size ?? "1024x1024",
            quality: quality ?? "medium",
        });
        res.json({ media_url });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

// --- Automatic Publishing Agent (run now) ---
agentsRouter.post("/publishing/run", requireAuth, requireRole("admin", "editor"), async (_req, res) => {
    const { data: settings } = await supabaseAdmin.from("settings").select("*").eq("id", 1).single();
    if (settings?.emergency_stop) return res.status(423).json({ error: "Emergency stop is ON. Publishing disabled." });
    if (!settings?.auto_publish) return res.status(409).json({ error: "Auto-publish is OFF in Settings." });

    const { data: agent } = await supabaseAdmin.from("agents").select("enabled, tasks_today").eq("id", "publishing").single();
    if (!agent?.enabled) return res.status(409).json({ error: "Publishing agent disabled." });

    const { data: due } = await supabaseAdmin
        .from("posts")
        .select("*")
        .eq("status", "scheduled")
        .lte("scheduled_for", new Date().toISOString())
        .order("scheduled_for");

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const post of due ?? []) {
        // Atomic claim — mirror the scheduler's logic
        const { data: claimed } = await supabaseAdmin
            .from("posts")
            .update({ status: "publishing" })
            .eq("id", post.id).eq("status", "scheduled")
            .select("id").maybeSingle();
        if (!claimed) continue;

        try {
            const { publishToFacebook, publishToInstagram } = await import("../lib/meta.js");
            const external_ids: Record<string, string> = {};
            for (const platform of post.platforms as string[]) {
                if (platform === "facebook") {
                    const r = await publishToFacebook(post.content);
                    external_ids.facebook = r.id;
                }
                if (platform === "instagram") {
                    if (!post.media_url) throw new Error("Instagram requires media_url");
                    const r = await publishToInstagram(post.content, post.media_url);
                    external_ids.instagram = r.id;
                }
            }
            await supabaseAdmin.from("posts").update({
                status: "published",
                published_at: new Date().toISOString(),
                external_ids,
                publish_error: null,
            }).eq("id", post.id);
            results.push({ id: post.id, ok: true });
        } catch (e: any) {
            await supabaseAdmin.from("posts").update({
                status: "failed",
                publish_error: e.message,
            }).eq("id", post.id);
            results.push({ id: post.id, ok: false, error: e.message });
        }
    }

    await supabaseAdmin.from("agents").update({
        tasks_today: Number(agent.tasks_today ?? 0) + results.filter((r) => r.ok).length,
        last_run_at: new Date().toISOString(),
    }).eq("id", "publishing");

    await logActivity(_req.user!.display_name || "user", _req.user!.role, "Ran publishing agent", "agents");
    res.json({ processed: results.length, results });
});

// --- Engagement Agent ---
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
        const insight = await analyticsInsight({ posts: posts ?? [], accounts: accounts ?? [] });
        res.json({ insight });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});