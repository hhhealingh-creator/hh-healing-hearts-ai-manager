import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { syncAll, syncFacebook, syncInstagram } from "../lib/sync.js";
import { processDueScheduledPosts } from "../lib/scheduler.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const syncRouter = Router();

syncRouter.post("/facebook", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    try {
        const result = await syncFacebook();
        await logActivity(req.user!.display_name || "user", req.user!.role, "Synced Facebook", "integrations");
        res.json(result);
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

syncRouter.post("/instagram", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    try {
        const result = await syncInstagram();
        await logActivity(req.user!.display_name || "user", req.user!.role, "Synced Instagram", "integrations");
        res.json(result);
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

syncRouter.post("/all", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    const results = await syncAll();
    await logActivity(req.user!.display_name || "user", req.user!.role, "Synced all platforms", "integrations");
    res.json(results);
});

/**
 * Manually drain the scheduled-post queue. Useful from the UI ("Publish now")
 * and for debugging. The background scheduler runs this automatically every
 * 30 s; calling it here is purely belt-and-braces.
 */
syncRouter.post("/process-due", requireAuth, requireRole("admin", "editor"), async (req, res) => {
    try {
        const processed = await processDueScheduledPosts();
        if (processed.length) {
            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                `Processed ${processed.length} due post(s)`,
                "content"
            );
        }
        res.json({ processed });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

/**
 * Remove seeded/dumped data. Deletes every post/comment NOT created by a
 * Meta sync (is_synced = false). Use ?all=1 to also wipe the activity log.
 */
syncRouter.post("/reset", requireAuth, requireRole("admin"), async (req, res) => {
    const wipeActivity = String(req.query.all) === "1";

    const { data: deletedPosts, error: pErr } = await supabaseAdmin
        .from("posts").delete().eq("is_synced", false).select("id");
    if (pErr) return res.status(500).json({ error: pErr.message });

    const { data: deletedComments, error: cErr } = await supabaseAdmin
        .from("comments").delete().eq("is_synced", false).select("id");
    if (cErr) return res.status(500).json({ error: cErr.message });

    if (wipeActivity) {
        await supabaseAdmin.from("activity_log").delete().neq("id", "00000000-0000-0000-0000-000000000000");
    }

    await logActivity(req.user!.display_name || "user", req.user!.role, "Reset non-synced data", "system");
    res.json({
        ok: true,
        deleted: { posts: deletedPosts?.length ?? 0, comments: deletedComments?.length ?? 0 },
    });
});