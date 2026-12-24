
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
            "photo_publishing_mode",
            "photo_auto_publish_enabled",
            "photo_auto_publish_platforms",
            "photo_max_per_day",
        ];

        const patch: Record<string, unknown> = {};

        for (const key of allowed) {
            if (key in req.body) {
                patch[key] = req.body[key];
            }
        }

        if ("photo_publishing_mode" in patch &&
            !["approval", "automatic"].includes(String(patch.photo_publishing_mode))) {
            return res.status(400).json({ error: "photo_publishing_mode must be approval or automatic." });
        }

        if ("photo_auto_publish_enabled" in patch &&
            typeof patch.photo_auto_publish_enabled !== "boolean") {
            return res.status(400).json({ error: "photo_auto_publish_enabled must be a boolean." });
        }

        if ("photo_auto_publish_platforms" in patch) {
            const platforms = patch.photo_auto_publish_platforms;
            if (!Array.isArray(platforms) || platforms.length < 1 ||
                platforms.some((p) => p !== "facebook" && p !== "instagram")) {
                return res.status(400).json({ error: "photo_auto_publish_platforms must contain facebook and/or instagram." });
            }
        }

        if ("photo_max_per_day" in patch &&
            (!Number.isInteger(patch.photo_max_per_day) ||
                Number(patch.photo_max_per_day) < 1 ||
                Number(patch.photo_max_per_day) > 20)) {
            return res.status(400).json({ error: "photo_max_per_day must be an integer between 1 and 20." });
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
