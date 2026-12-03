import { Router } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const postsRouter = Router();

// `publishing` is a scheduler-only intermediate state — never accept it
// from clients. Also reject `scheduled` with no `scheduled_for` at the
// app layer so the 400 is friendly; the DB constraint backstops it.
const postObjectSchema = z.object({
    content: z.string().min(1).max(5000),
    platforms: z.array(z.enum(["facebook", "instagram"])).min(1),
    media_url: z.string().url().nullable().optional(),
    status: z.enum(["draft", "scheduled", "published", "failed", "needs_review"]).optional(),
    scheduled_for: z.string().datetime().nullable().optional(),
});

const createSchema = postObjectSchema.refine(
    (v) => v.status !== "scheduled" || !!v.scheduled_for,
    { message: "scheduled_for is required when status = 'scheduled'", path: ["scheduled_for"] }
);

const patchSchema = postObjectSchema.partial().refine(
    (v) => v.status !== "scheduled" || !!v.scheduled_for,
    { message: "scheduled_for is required when setting status = 'scheduled'", path: ["scheduled_for"] }
);

function isConstraintError(err: { message?: string } | null | undefined) {
    return !!err?.message && err.message.includes("posts_scheduled_needs_time");
}

postsRouter.get("/", requireAuth, async (req, res) => {
    const { status, platform } = req.query as Record<string, string | undefined>;
    let q = supabaseAdmin.from("posts").select("*").order("created_at", { ascending: false });
    if (status) q = q.eq("status", status);
    if (platform) q = q.contains("platforms", [platform]);
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

postsRouter.post("/", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });

    const payload = { ...parsed.data, status: parsed.data.status ?? "draft" };
    const { data, error } = await supabaseAdmin.from("posts").insert(payload).select().single();
    if (error) {
        if (isConstraintError(error)) {
            return res.status(400).json({ error: "scheduled_for is required when status = 'scheduled'" });
        }
        return res.status(500).json({ error: error.message });
    }

    await logActivity(req.user!.display_name || "user", req.user!.role, `Created post`, "content");
    res.status(201).json(data);
});

postsRouter.patch("/:id", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });

    const { data, error } = await supabaseAdmin
        .from("posts").update(parsed.data).eq("id", req.params.id).select().single();
    if (error) {
        if (isConstraintError(error)) {
            return res.status(400).json({ error: "scheduled_for is required when status = 'scheduled'" });
        }
        return res.status(500).json({ error: error.message });
    }

    await logActivity(req.user!.display_name || "user", req.user!.role, `Updated post`, "content");
    res.json(data);
});

postsRouter.delete("/:id", requireAuth, requireRole("admin"), async (req, res) => {
    const { error } = await supabaseAdmin.from("posts").delete().eq("id", req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await logActivity(req.user!.display_name || "user", req.user!.role, `Deleted post`, "content");
    res.json({ ok: true });
});