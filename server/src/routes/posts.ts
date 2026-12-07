
import { Router } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase.js";
import {
    logActivity,
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const postsRouter = Router();

/*
|--------------------------------------------------------------------------
| Validation
|--------------------------------------------------------------------------
*/

// Normal users can create or edit drafts and posts awaiting review.
// Only the administrator approval endpoint can schedule a post.
const clientStatusSchema = z.enum([
    "draft",
    "needs_review",
]);

const postObjectSchema = z.object({
    content: z.string().min(1).max(5000),

    platforms: z.array(
        z.enum(["facebook", "instagram"])
    ).min(1),

    media_url: z.string().url().nullable().optional(),

    status: clientStatusSchema.optional(),

    scheduled_for: z.string().datetime().nullable().optional(),
});

const createSchema = postObjectSchema;

const patchSchema = postObjectSchema.partial();

const approveSchema = z.object({
    scheduled_for: z.string().datetime().optional(),
});

function isConstraintError(
    err: { message?: string } | null | undefined
): boolean {
    return !!err?.message &&
        (
            err.message.includes("posts_status_check") ||
            err.message.includes("posts_scheduled_needs_time")
        );
}

/*
|--------------------------------------------------------------------------
| GET POSTS
|--------------------------------------------------------------------------
*/

postsRouter.get("/", requireAuth, async (req, res) => {
    const {
        status,
        platform,
    } = req.query as Record<string, string | undefined>;

    let query = supabaseAdmin
        .from("posts")
        .select("*")
        .order("created_at", { ascending: false });

    if (status) {
        query = query.eq("status", status);
    }

    if (platform) {
        query = query.contains("platforms", [platform]);
    }

    const { data, error } = await query;

    if (error) {
        return res.status(500).json({
            error: error.message,
        });
    }

    return res.json(data);
});

/*
|--------------------------------------------------------------------------
| CREATE POST
|--------------------------------------------------------------------------
*/

postsRouter.post(
    "/",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const parsed = createSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid input",
                details: parsed.error.flatten(),
            });
        }

        const payload = {
            ...parsed.data,

            // New posts default to the approval queue.
            status: parsed.data.status ?? "needs_review",

            // A new post has not been published.
            published_at: null,

            // Do not allow a client to supply publishing results.
            external_ids: {},
            publish_error: null,
        };

        const { data, error } = await supabaseAdmin
            .from("posts")
            .insert(payload)
            .select()
            .single();

        if (error) {
            if (isConstraintError(error)) {
                return res.status(400).json({
                    error: error.message,
                });
            }

            return res.status(500).json({
                error: error.message,
            });
        }

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            "Created post for review",
            "content"
        );

        return res.status(201).json(data);
    }
);

/*
|--------------------------------------------------------------------------
| UPDATE POST
|--------------------------------------------------------------------------
*/

postsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const parsed = patchSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid input",
                details: parsed.error.flatten(),
            });
        }

        const updates = {
            ...parsed.data,
        };

        // Do not let normal editing change publishing results,
        // publication dates, or platform IDs.
        delete (updates as Record<string, unknown>).published_at;
        delete (updates as Record<string, unknown>).external_ids;
        delete (updates as Record<string, unknown>).publish_error;

        const { data, error } = await supabaseAdmin
            .from("posts")
            .update(updates)
            .eq("id", req.params.id)
            .select()
            .maybeSingle();

        if (error) {
            if (isConstraintError(error)) {
                return res.status(400).json({
                    error: error.message,
                });
            }

            return res.status(500).json({
                error: error.message,
            });
        }

        if (!data) {
            return res.status(404).json({
                error: "Post not found",
            });
        }

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            "Updated post",
            "content"
        );

        return res.json(data);
    }
);

/*
|--------------------------------------------------------------------------
| APPROVE POST
|--------------------------------------------------------------------------
|
| POST /api/posts/:id/approve
|
| Admin only.
| If scheduled_for is omitted, the post is scheduled immediately.
| The scheduler publishes it on its next check.
*/

postsRouter.post(
    "/:id/approve",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const parsed = approveSchema.safeParse(req.body ?? {});

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid approval details",
                details: parsed.error.flatten(),
            });
        }

        const scheduledFor =
            parsed.data.scheduled_for ?? new Date().toISOString();

        const { data, error } = await supabaseAdmin
            .from("posts")
            .update({
                status: "scheduled",
                scheduled_for: scheduledFor,
            })
            .eq("id", req.params.id)
            .eq("status", "needs_review")
            .select()
            .maybeSingle();

        if (error) {
            if (isConstraintError(error)) {
                return res.status(400).json({
                    error: error.message,
                });
            }

            return res.status(500).json({
                error: error.message,
            });
        }

        if (!data) {
            return res.status(409).json({
                error:
                    "Post not found or it is no longer waiting for approval.",
            });
        }

        await logActivity(
            req.user!.display_name || "admin",
            req.user!.role,
            "Approved and scheduled post",
            "content"
        );

        return res.json({
            message: "Post approved and scheduled successfully.",
            post: data,
        });
    }
);

/*
|--------------------------------------------------------------------------
| REJECT POST
|--------------------------------------------------------------------------
|
| POST /api/posts/:id/reject
|
| Admin only.
| Rejected posts are returned to draft so they can be edited.
*/

postsRouter.post(
    "/:id/reject",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const { data, error } = await supabaseAdmin
            .from("posts")
            .update({
                status: "draft",
                scheduled_for: null,
            })
            .eq("id", req.params.id)
            .eq("status", "needs_review")
            .select()
            .maybeSingle();

        if (error) {
            return res.status(500).json({
                error: error.message,
            });
        }

        if (!data) {
            return res.status(409).json({
                error:
                    "Post not found or it is no longer waiting for approval.",
            });
        }

        await logActivity(
            req.user!.display_name || "admin",
            req.user!.role,
            "Returned post to draft",
            "content"
        );

        return res.json({
            message: "Post returned to drafts.",
            post: data,
        });
    }
);

/*
|--------------------------------------------------------------------------
| DELETE POST
|--------------------------------------------------------------------------
*/

postsRouter.delete(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const { error } = await supabaseAdmin
            .from("posts")
            .delete()
            .eq("id", req.params.id);

        if (error) {
            return res.status(500).json({
                error: error.message,
            });
        }

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            "Deleted post",
            "content"
        );

        return res.json({
            ok: true,
        });
    }
);
