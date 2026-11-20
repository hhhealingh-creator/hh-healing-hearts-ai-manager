import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const settingsRouter = Router();

settingsRouter.get("/", requireAuth, async (_req, res) => {
    const { data, error } = await supabaseAdmin.from("settings").select("*").eq("id", 1).single();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});

settingsRouter.patch("/", requireAuth, requireRole("admin"), async (req, res) => {
    const allowed = [
        "org_name", "timezone", "auto_publish", "auto_reply",
        "quiet_hours_start", "quiet_hours_end", "escalation_email",
        "emergency_stop",
    ];
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No valid fields" });

    const { data, error } = await supabaseAdmin
        .from("settings").update(patch).eq("id", 1).select().single();
    if (error) return res.status(500).json({ error: error.message });

    const action =
        "emergency_stop" in patch
            ? patch.emergency_stop ? "Emergency stop ENGAGED" : "Emergency stop released"
            : "Updated settings";
    await logActivity(req.user!.display_name || "user", req.user!.role, action, "settings");
    res.json(data);
});