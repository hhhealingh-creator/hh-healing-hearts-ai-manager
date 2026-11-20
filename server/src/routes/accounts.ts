import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const accountsRouter = Router();

accountsRouter.get("/", requireAuth, async (_req, res) => {
    const { data, error } = await supabaseAdmin.from("accounts").select("*").order("platform");
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

accountsRouter.patch("/:id", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const { id } = req.params;
    const allowed = ["status", "publishing_enabled", "name", "handle", "followers", "last_synced_at"];
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No valid fields" });

    const { data, error } = await supabaseAdmin
        .from("accounts").update(patch).eq("id", id).select().single();
    if (error) return res.status(500).json({ error: error.message });

    await logActivity(req.user!.display_name || req.user!.email || "user", req.user!.role, `Updated ${id}`, "integrations");
    res.json(data);
});