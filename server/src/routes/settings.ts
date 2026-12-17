
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const settingsRouter = Router();

// Only Admins can view system settings.
settingsRouter.get(
    "/",
    requireAuth,
    requireRole("admin"),
    async (_req, res) => {
        const { data, error } = await supabaseAdmin
            .from("settings")
            .select("*")
            .eq("id", 1)
            .single();

        if (error) {
            return res.status(500).json({ error: error.message });
        }

        return res.json(data);
    }
);

// Only Admins can update system settings.
settingsRouter.patch(
    "/",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const allowed = [
            "org_name",
            "timezone",
            "auto_publish",
            "auto_reply",
            "quiet_hours_start",
            "quiet_hours_end",
            "escalation_email",
            "emergency_stop",
        ];

        const patch: Record<string, unknown> = {};

        for (const key of allowed) {
            if (key in req.body) {
                patch[key] = req.body[key];
            }
        }

        if (Object.keys(patch).length === 0) {
            return res.status(400).json({
                error: "No valid fields provided",
            });
        }

        const { data, error } = await supabaseAdmin
            .from("settings")
            .update(patch)
            .eq("id", 1)
            .select()
            .single();

        if (error) {
            return res.status(500).json({
                error: error.message,
            });
        }

        const action =
            "emergency_stop" in patch
                ? patch.emergency_stop
                    ? "Emergency stop ENGAGED"
                    : "Emergency stop released"
                : "Updated settings";

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            action,
            "settings"
        );

        return res.json(data);
    }
);
