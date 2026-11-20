import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { classifyComment, shouldEscalate } from "../lib/classify.js";
import { draftReply } from "../lib/ai.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const commentsRouter = Router();

commentsRouter.get("/", requireAuth, async (req, res) => {
    const { status, platform } = req.query as Record<string, string | undefined>;
    let q = supabaseAdmin.from("comments").select("*").order("created_at", { ascending: false });
    if (status) q = q.eq("status", status);
    if (platform) q = q.eq("platform", platform);
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

commentsRouter.post("/", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { author, message, platform } = req.body || {};
    if (!author || !message || !platform) return res.status(400).json({ error: "Missing fields" });

    const category = classifyComment(message);
    const status = shouldEscalate(category) ? "escalated" : "new";
    const assigned_to = shouldEscalate(category) ? "Alex Admin" : null;

    const { data, error } = await supabaseAdmin
        .from("comments")
        .insert({ author, message, platform, category, status, assigned_to })
        .select().single();
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(data);
});

commentsRouter.post("/:id/reply", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { reply } = req.body || {};
    if (!reply) return res.status(400).json({ error: "Reply required" });
    const { data, error } = await supabaseAdmin
        .from("comments").update({ reply, status: "auto_replied" }).eq("id", req.params.id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    await logActivity(req.user!.display_name || "user", req.user!.role, `Replied to comment`, "comments");
    res.json(data);
});

commentsRouter.patch("/:id", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const allowed = ["status", "category", "reply", "assigned_to"];
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
    const { data, error } = await supabaseAdmin
        .from("comments").update(patch).eq("id", req.params.id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

// AI-suggested reply (does not auto-send)
commentsRouter.post("/:id/suggest", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { data: c, error } = await supabaseAdmin.from("comments").select("*").eq("id", req.params.id).single();
    if (error || !c) return res.status(404).json({ error: "Not found" });
    try {
        const suggestion = await draftReply(c.message, c.category || "routine");
        res.json({ suggestion });
    } catch (e: any) {
        res.status(503).json({ error: e.message });
    }
});