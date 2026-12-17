
import { Router } from "express";
import { z } from "zod";

import { supabaseAdmin } from "../lib/supabase.js";
import {
    classifyComment,
    shouldEscalate,
} from "../lib/classify.js";
import { draftReply } from "../lib/ai.js";
import {
    logActivity,
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const commentsRouter = Router();

/*
|--------------------------------------------------------------------------
| Validation
|--------------------------------------------------------------------------
*/

const createCommentSchema = z.object({
    author: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(10000),
    platform: z.enum(["facebook", "instagram", "tiktok"]),
});

const replySchema = z.object({
    reply: z.string().trim().min(1).max(10000),
});

const updateCommentSchema = z.object({
    status: z.enum([
        "new",
        "escalated",
        "resolved",
        "auto_replied",
    ]).optional(),

    category: z.string().trim().min(1).max(100).optional(),

    reply: z.string().max(10000).nullable().optional(),

    assigned_to: z.string().max(200).nullable().optional(),
});

/*
|--------------------------------------------------------------------------
| Sensitive Comment Detection
|--------------------------------------------------------------------------
|
| Always classify the original message instead of trusting a category
| string retrieved from the database.
|
| Sensitive comments must be escalated and must not receive automatic
| replies from Editors.
|--------------------------------------------------------------------------
*/

function isSensitiveComment(comment: {
    message?: string | null;
    status?: string | null;
}): boolean {
    const detectedCategory = classifyComment(
        comment.message || ""
    );

    return (
        comment.status === "escalated" ||
        shouldEscalate(detectedCategory)
    );
}

/*
|--------------------------------------------------------------------------
| GET COMMENTS
|--------------------------------------------------------------------------
|
| Only Admins and Editors can access the comments inbox.
|--------------------------------------------------------------------------
*/

commentsRouter.get(
    "/",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const { status, platform } =
                req.query as Record<string, string | undefined>;

            let query = supabaseAdmin
                .from("comments")
                .select("*")
                .order("created_at", { ascending: false });

            if (status) {
                query = query.eq("status", status);
            }

            if (platform) {
                query = query.eq("platform", platform);
            }

            const { data, error } = await query;

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            return res.json(data ?? []);
        } catch {
            return res.status(500).json({
                error: "Unable to load comments.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| CREATE COMMENT
|--------------------------------------------------------------------------
|
| Admins and Editors can add comments.
| Sensitive comments are automatically marked as escalated.
|--------------------------------------------------------------------------
*/

commentsRouter.post(
    "/",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const parsed = createCommentSchema.safeParse(
                req.body
            );

            if (!parsed.success) {
                return res.status(400).json({
                    error: "Invalid comment information.",
                    details: parsed.error.flatten(),
                });
            }

            const { author, message, platform } = parsed.data;

            const category = classifyComment(message);

            const escalated = shouldEscalate(category);

            const status = escalated
                ? "escalated"
                : "new";

            const assigned_to = escalated
                ? "Alex Admin"
                : null;

            const { data, error } = await supabaseAdmin
                .from("comments")
                .insert({
                    author,
                    message,
                    platform,
                    category,
                    status,
                    assigned_to,
                })
                .select()
                .single();

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                escalated
                    ? "Created an escalated comment"
                    : "Created a comment",
                "comments"
            );

            return res.status(201).json(data);
        } catch {
            return res.status(500).json({
                error: "Unable to create comment.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| REPLY TO COMMENT
|--------------------------------------------------------------------------
|
| Admins and Editors can record replies to routine comments.
| Editors cannot reply to sensitive or escalated comments.
|
| IMPORTANT:
| This endpoint records a reply in the database.
| It does not send a reply to Facebook, Instagram, or TikTok.
|--------------------------------------------------------------------------
*/

commentsRouter.post(
    "/:id/reply",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const parsed = replySchema.safeParse(req.body);

            if (!parsed.success) {
                return res.status(400).json({
                    error: "A valid reply is required.",
                    details: parsed.error.flatten(),
                });
            }

            const { reply } = parsed.data;

            const { data: comment, error: fetchError } =
                await supabaseAdmin
                    .from("comments")
                    .select("*")
                    .eq("id", req.params.id)
                    .maybeSingle();

            if (fetchError) {
                return res.status(500).json({
                    error: fetchError.message,
                });
            }

            if (!comment) {
                return res.status(404).json({
                    error: "Comment not found.",
                });
            }

            if (
                req.user!.role === "editor" &&
                isSensitiveComment(comment)
            ) {
                return res.status(403).json({
                    error:
                        "This comment requires Admin review. Editors cannot reply to sensitive or escalated comments.",
                });
            }

            const { data, error } = await supabaseAdmin
                .from("comments")
                .update({
                    reply,
                    status: "resolved",
                })
                .eq("id", req.params.id)
                .select()
                .single();

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Recorded a comment reply",
                "comments"
            );

            return res.json({
                ...data,
                automatically_sent: false,
            });
        } catch {
            return res.status(500).json({
                error: "Unable to record comment reply.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| UPDATE COMMENT
|--------------------------------------------------------------------------
|
| Only Admins can change comment status, category, assignment,
| or saved reply.
|--------------------------------------------------------------------------
*/

commentsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const parsed = updateCommentSchema.safeParse(
                req.body
            );

            if (!parsed.success) {
                return res.status(400).json({
                    error: "Invalid comment update.",
                    details: parsed.error.flatten(),
                });
            }

            const patch = parsed.data;

            if (Object.keys(patch).length === 0) {
                return res.status(400).json({
                    error: "No valid update fields provided.",
                });
            }

            const { data, error } = await supabaseAdmin
                .from("comments")
                .update(patch)
                .eq("id", req.params.id)
                .select()
                .maybeSingle();

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            if (!data) {
                return res.status(404).json({
                    error: "Comment not found.",
                });
            }

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Updated a comment",
                "comments"
            );

            return res.json(data);
        } catch {
            return res.status(500).json({
                error: "Unable to update comment.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| AI-SUGGESTED REPLY
|--------------------------------------------------------------------------
|
| Generates a suggested reply only.
| It never sends or publishes the suggestion automatically.
|
| Editors cannot generate suggestions for sensitive comments.
|--------------------------------------------------------------------------
*/

commentsRouter.post(
    "/:id/suggest",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const { data: comment, error } =
                await supabaseAdmin
                    .from("comments")
                    .select("*")
                    .eq("id", req.params.id)
                    .maybeSingle();

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            if (!comment) {
                return res.status(404).json({
                    error: "Comment not found.",
                });
            }

            if (
                req.user!.role === "editor" &&
                isSensitiveComment(comment)
            ) {
                return res.status(403).json({
                    error:
                        "This comment requires Admin review. AI reply suggestions are disabled for sensitive or escalated comments.",
                });
            }

            // classifyComment returns the CommentCategory type
            // expected by draftReply().
            const category = classifyComment(
                comment.message || ""
            );

            const suggestion = await draftReply(
                comment.message,
                category
            );

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Generated an AI comment reply suggestion",
                "comments"
            );

            return res.json({
                suggestion,
                automatically_sent: false,
            });
        } catch {
            return res.status(503).json({
                error:
                    "Unable to generate an AI reply suggestion. Please try again.",
            });
        }
    }
);
