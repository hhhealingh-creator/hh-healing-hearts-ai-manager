
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const accountsRouter = Router();

// All authorized roles can view safe account information.
accountsRouter.get(
    "/",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (_req, res) => {
        const { data, error } = await supabaseAdmin
            .from("accounts")
            .select(`
                id,
                platform,
                status,
                name,
                handle,
                followers,
                publishing_enabled,
                last_synced_at,
                external_id
            `)
            .order("platform");

        if (error) {
            return res.status(500).json({ error: error.message });
        }

        return res.json(data);
    }
);

// Only Admins can update connected accounts.
accountsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const { id } = req.params;

        const allowed = [
            "status",
            "publishing_enabled",
            "name",
            "handle",
            "followers",
            "last_synced_at",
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
            .from("accounts")
            .update(patch)
            .eq("id", id)
            .select()
            .single();

        if (error) {
            return res.status(500).json({
                error: error.message,
            });
        }

        await logActivity(
            req.user!.display_name || req.user!.email || "user",
            req.user!.role,
            `Updated account ${id}`,
            "integrations"
        );

        return res.json(data);
    }
);
