
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import {
    syncAll,
    syncFacebook,
    syncInstagram,
} from "../lib/sync.js";
import {
    processDueScheduledPosts,
} from "../lib/scheduler.js";
import {
    logActivity,
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const syncRouter = Router();

/* ------------------------------------------------------------------ */
/* FACEBOOK SYNC                                                       */
/* POST /api/sync/facebook                                             */
/* Admin only                                                          */
/* ------------------------------------------------------------------ */

syncRouter.post(
    "/facebook",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const result = await syncFacebook();

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Synced Facebook",
                "integrations"
            );

            return res.json(result);
        } catch (error: any) {
            console.error("[FACEBOOK SYNC ERROR]", error);

            return res.status(502).json({
                error: error?.message || "Facebook synchronization failed.",
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* INSTAGRAM SYNC                                                      */
/* POST /api/sync/instagram                                            */
/* Admin only                                                          */
/* ------------------------------------------------------------------ */

syncRouter.post(
    "/instagram",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const result = await syncInstagram();

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Synced Instagram",
                "integrations"
            );

            return res.json(result);
        } catch (error: any) {
            console.error("[INSTAGRAM SYNC ERROR]", error);

            return res.status(502).json({
                error: error?.message || "Instagram synchronization failed.",
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* SYNC ALL PLATFORMS                                                  */
/* POST /api/sync/all                                                  */
/* Admin only                                                          */
/* ------------------------------------------------------------------ */

syncRouter.post(
    "/all",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const results = await syncAll();

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Synced all platforms",
                "integrations"
            );

            return res.json(results);
        } catch (error: any) {
            console.error("[SYNC ALL ERROR]", error);

            return res.status(502).json({
                error: error?.message || "Platform synchronization failed.",
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* PROCESS DUE SCHEDULED POSTS                                         */
/* POST /api/sync/process-due                                          */
/* Admin only                                                          */
/*                                                                      */
/* Manual publishing trigger. The background scheduler remains       */
/* responsible for automatically processing scheduled posts.          */
/* ------------------------------------------------------------------ */

syncRouter.post(
    "/process-due",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const processed = await processDueScheduledPosts();

            if (processed.length > 0) {
                await logActivity(
                    req.user!.display_name || "user",
                    req.user!.role,
                    `Processed ${processed.length} due post(s)`,
                    "content"
                );
            }

            return res.json({
                processed,
            });
        } catch (error: any) {
            console.error("[PROCESS DUE POSTS ERROR]", error);

            return res.status(502).json({
                error: error?.message || "Unable to process scheduled posts.",
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* RESET NON-SYNCED DATA                                               */
/* POST /api/sync/reset                                                */
/* Admin only                                                          */
/* ------------------------------------------------------------------ */

syncRouter.post(
    "/reset",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const wipeActivity = String(req.query.all) === "1";

            const {
                data: deletedPosts,
                error: postsError,
            } = await supabaseAdmin
                .from("posts")
                .delete()
                .eq("is_synced", false)
                .select("id");

            if (postsError) {
                return res.status(500).json({
                    error: postsError.message,
                });
            }

            const {
                data: deletedComments,
                error: commentsError,
            } = await supabaseAdmin
                .from("comments")
                .delete()
                .eq("is_synced", false)
                .select("id");

            if (commentsError) {
                return res.status(500).json({
                    error: commentsError.message,
                });
            }

            if (wipeActivity) {
                const { error: activityError } = await supabaseAdmin
                    .from("activity_log")
                    .delete()
                    .neq(
                        "id",
                        "00000000-0000-0000-0000-000000000000"
                    );

                if (activityError) {
                    return res.status(500).json({
                        error: activityError.message,
                    });
                }
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Reset non-synced data",
                "system"
            );

            return res.json({
                ok: true,
                deleted: {
                    posts: deletedPosts?.length ?? 0,
                    comments: deletedComments?.length ?? 0,
                },
            });
        } catch (error: any) {
            console.error("[SYNC RESET ERROR]", error);

            return res.status(500).json({
                error: error?.message || "Data reset failed.",
            });
        }
    }
);
