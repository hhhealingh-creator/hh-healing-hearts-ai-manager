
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
| Validation schemas
|--------------------------------------------------------------------------
*/

const adminStatusSchema = z.enum([
    "draft",
    "needs_review",
    "scheduled",
]);

const editorStatusSchema = z.enum([
    "draft",
    "needs_review",
]);

const basePostSchema = z.object({
    content: z.string().trim().min(1).max(5000),
    platforms: z.array(z.enum(["facebook", "instagram"])).min(1),
    media_url: z.string().url().nullable().optional(),
});

const adminCreateSchema = basePostSchema.extend({
    status: adminStatusSchema.optional(),
    scheduled_for: z.string().datetime().nullable().optional(),
});

const editorCreateSchema = basePostSchema.extend({
    status: editorStatusSchema.optional(),
});

const adminPatchSchema = z.object({
    content: z.string().trim().min(1).max(5000).optional(),
    platforms: z.array(z.enum(["facebook", "instagram"])).min(1).optional(),
    media_url: z.string().url().nullable().optional(),
    status: adminStatusSchema.optional(),
    scheduled_for: z.string().datetime().nullable().optional(),
});

const editorPatchSchema = z.object({
    content: z.string().trim().min(1).max(5000).optional(),
    platforms: z.array(z.enum(["facebook", "instagram"])).min(1).optional(),
    media_url: z.string().url().nullable().optional(),
    status: editorStatusSchema.optional(),
});

const approveSchema = z.object({
    scheduled_for: z.string().datetime().optional(),
});

/*
|--------------------------------------------------------------------------
| Helpers
|--------------------------------------------------------------------------
*/

function isAdministrator(role: string | undefined): boolean {
    return role === "admin";
}

function isConstraintError(
    err: { message?: string } | null | undefined
): boolean {
    return !!err?.message && (
        err.message.includes("posts_status_check") ||
        err.message.includes("posts_scheduled_needs_time")
    );
}

function validateInstagramMedia(
    platforms: string[],
    mediaUrl: string | null | undefined,
    status: string
): boolean {
    if (status === "draft") return true;

    return !platforms.includes("instagram") || !!mediaUrl;
}

function validateScheduledTime(
    status: string | undefined,
    scheduledFor: string | null | undefined
): boolean {
    return status !== "scheduled" || !!scheduledFor;
}

/*
|--------------------------------------------------------------------------
| GET POSTS NEEDING REVIEW
| GET /api/posts/needs-review
|--------------------------------------------------------------------------
|
| Admin only.
|
| Scheduler-created posts may not have created_by populated.
| This endpoint therefore does not filter by created_by.
|
*/

postsRouter.get(
    "/needs-review",
    requireAuth,
    requireRole("admin"),
    async (_req, res) => {
        try {
            const { data, error } = await supabaseAdmin
                .from("posts")
                .select("*")
                .eq("status", "needs_review")
                .order("created_at", { ascending: false });

            if (error) {
                console.error(
                    "[POSTS] Failed to load posts awaiting review:",
                    error.message
                );

                return res.status(500).json({
                    error: "Unable to retrieve posts awaiting review.",
                    details: error.message,
                });
            }

            return res.json(data ?? []);
        } catch (error: any) {
            console.error(
                "[POSTS] Unexpected Needs Review error:",
                error
            );

            return res.status(500).json({
                error: "An unexpected error occurred while loading posts awaiting review.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| GET POSTS
| GET /api/posts
|--------------------------------------------------------------------------
|
| Admin: sees all posts.
| Editor: sees their own posts plus scheduled/published content.
|
*/

postsRouter.get("/", requireAuth, async (req, res) => {
    const { status, platform } = req.query as Record<
        string,
        string | undefined
    >;

    let query = supabaseAdmin
        .from("posts")
        .select("*")
        .order("created_at", { ascending: false });

    if (req.user!.role === "editor") {
        query = query.or(
            `created_by.eq.${req.user!.id}, status.in.(scheduled, published, partially_published)`
        );
    }

    if (status) {
        query = query.eq("status", status);
    }

    if (platform) {
        query = query.contains("platforms", [platform]);
    }

    const { data, error } = await query;

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    return res.json(data ?? []);
});

/*
|--------------------------------------------------------------------------
| CREATE POST
| POST /api/posts
|--------------------------------------------------------------------------
|
| Admin: draft, needs_review or scheduled.
| Editor: draft or needs_review only.
|
*/

postsRouter.post(
    "/",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const isAdmin = isAdministrator(req.user!.role);

        const parsed = isAdmin
            ? adminCreateSchema.safeParse(req.body)
            : editorCreateSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid post input",
                details: parsed.error.flatten(),
            });
        }

        const status = parsed.data.status ?? "needs_review";

        const scheduledFor =
            isAdmin && "scheduled_for" in parsed.data
                ? parsed.data.scheduled_for
                : undefined;

        if (!validateInstagramMedia(
            parsed.data.platforms,
            parsed.data.media_url,
            status
        )) {
            return res.status(400).json({
                error: "Instagram posts require an image before they can be submitted or scheduled.",
            });
        }

        if (!validateScheduledTime(status, scheduledFor)) {
            return res.status(400).json({
                error: "Scheduled posts must have a scheduled date and time.",
            });
        }

        const payload = {
            content: parsed.data.content,
            platforms: parsed.data.platforms,
            media_url: parsed.data.media_url ?? null,
            status,
            scheduled_for: scheduledFor ?? null,
            created_by: req.user!.id,
            published_at: null,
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
                return res.status(400).json({ error: error.message });
            }

            return res.status(500).json({ error: error.message });
        }

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            `Created ${status} post`,
            "content"
        );

        return res.status(201).json(data);
    }
);

/*
|--------------------------------------------------------------------------
| UPDATE POST
| PATCH /api/posts/:id
|--------------------------------------------------------------------------
|
| Admin: can edit any post using permitted client fields.
| Editor: can edit only their own draft/review posts.
| Editors cannot set scheduled status or scheduled_for.
|
*/

postsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const isAdmin = isAdministrator(req.user!.role);

        const parsed = isAdmin
            ? adminPatchSchema.safeParse(req.body)
            : editorPatchSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid post update",
                details: parsed.error.flatten(),
            });
        }

        const updates: Record<string, unknown> = {
            ...parsed.data,
        };

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                error: "No valid fields provided.",
            });
        }

        // Prevent changes to server-managed publishing information.
        delete updates.published_at;
        delete updates.external_ids;
        delete updates.publish_error;
        delete updates.created_by;
        delete updates.is_synced;
        delete updates.external_id;
        delete updates.permalink;
        delete updates.metrics;

        if (updates.status === "scheduled") {
            const scheduledFor =
                updates.scheduled_for as string | null | undefined;

            if (!scheduledFor) {
                const { data: existing } = await supabaseAdmin
                    .from("posts")
                    .select("scheduled_for")
                    .eq("id", req.params.id)
                    .maybeSingle();

                if (!existing?.scheduled_for) {
                    return res.status(400).json({
                        error: "Scheduled posts must have a scheduled date and time.",
                    });
                }
            }
        }

        // Validate the final post content and media.
        const { data: existing, error: fetchError } = await supabaseAdmin
            .from("posts")
            .select("id, platforms, media_url, status")
            .eq("id", req.params.id)
            .maybeSingle();

        if (fetchError) {
            return res.status(500).json({ error: fetchError.message });
        }

        if (!existing) {
            return res.status(404).json({ error: "Post not found." });
        }

        const finalPlatforms =
            (updates.platforms as string[] | undefined) ??
            existing.platforms;

        const finalMedia =
            (updates.media_url as string | null | undefined) ??
            existing.media_url;

        const finalStatus =
            (updates.status as string | undefined) ??
            existing.status;

        if (!validateInstagramMedia(
            finalPlatforms,
            finalMedia,
            finalStatus
        )) {
            return res.status(400).json({
                error: "Instagram posts require an image before they can be submitted or scheduled.",
            });
        }

        let updateQuery = supabaseAdmin
            .from("posts")
            .update(updates)
            .eq("id", req.params.id);

        if (!isAdmin) {
            updateQuery = updateQuery
                .eq("created_by", req.user!.id)
                .in("status", ["draft", "needs_review"]);
        }

        const { data, error } = await updateQuery
            .select()
            .maybeSingle();

        if (error) {
            if (isConstraintError(error)) {
                return res.status(400).json({ error: error.message });
            }

            return res.status(500).json({ error: error.message });
        }

        if (!data) {
            return res.status(403).json({
                error: "You cannot edit this post. It may belong to another user or no longer be editable.",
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
| POST /api/posts/:id/approve
|--------------------------------------------------------------------------
|
| Admin only.
| Approval moves a post from needs_review to scheduled.
|
| Existing scheduled_for is preserved when available.
| An explicitly supplied scheduled_for takes priority.
| Posts without a scheduled date are scheduled immediately.
|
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

        const { data: existing, error: fetchError } = await supabaseAdmin
            .from("posts")
            .select("platforms, media_url, scheduled_for")
            .eq("id", req.params.id)
            .eq("status", "needs_review")
            .maybeSingle();

        if (fetchError) {
            return res.status(500).json({ error: fetchError.message });
        }

        if (!existing) {
            return res.status(409).json({
                error: "Post not found or no longer waiting for approval.",
            });
        }

        if (
            Array.isArray(existing.platforms) &&
            existing.platforms.includes("instagram") &&
            !existing.media_url
        ) {
            return res.status(400).json({
                error: "Instagram posts require an image before they can be approved.",
            });
        }

        const scheduledFor =
            parsed.data.scheduled_for ??
            existing.scheduled_for ??
            new Date().toISOString();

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
                return res.status(400).json({ error: error.message });
            }

            return res.status(500).json({ error: error.message });
        }

        if (!data) {
            return res.status(409).json({
                error: "Post not found or no longer waiting for approval.",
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
| REJECT / RETURN POST TO DRAFT
| POST /api/posts/:id/reject
|--------------------------------------------------------------------------
|
| Admin only.
|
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
            return res.status(500).json({ error: error.message });
        }

        if (!data) {
            return res.status(409).json({
                error: "Post not found or no longer waiting for approval.",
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
| DELETE /api/posts/:id
|--------------------------------------------------------------------------
|
| Admin only.
|
*/

postsRouter.delete(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const { data, error } = await supabaseAdmin
            .from("posts")
            .delete()
            .eq("id", req.params.id)
            .select("id")
            .maybeSingle();

        if (error) {
            return res.status(500).json({ error: error.message });
        }

        if (!data) {
            return res.status(404).json({ error: "Post not found." });
        }

        await logActivity(
            req.user!.display_name || "admin",
            req.user!.role,
            "Deleted post",
            "content"
        );

        return res.json({ ok: true });
    }
);
