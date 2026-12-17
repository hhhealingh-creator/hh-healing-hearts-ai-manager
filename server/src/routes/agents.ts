
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { aiEnabled, analyticsInsight, draftPost, draftReply } from "../lib/ai.js";
import { classifyComment, shouldEscalate } from "../lib/classify.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

import {
    publishDuePosts,
    runSchedulerTick,
    startAutoScheduler,
    stopAutoScheduler,
    getSchedulerStatus,
} from "../lib/autoScheduler.js";

import {
    getMonthlyTheme,
    getUpcomingPostSlots,
    MONTHLY_THEMES,
    CORE_PROGRAM_AREAS,
} from "../lib/contentCalendar.js";

export const agentsRouter = Router();

// ---------------------------------------------------------------------------
// HELPERS
// ---------------------------------------------------------------------------

function isSensitiveStoredCategory(category: unknown): boolean {
    const value = String(category ?? "").toLowerCase();

    return /crisis|medical|health|complaint|donat|fundrais|beneficiar|client|case/.test(
        value
    );
}

// ---------------------------------------------------------------------------
// AGENTS CRUD
// ---------------------------------------------------------------------------

// Only Admins can view agent configuration.
agentsRouter.get(
    "/",
    requireAuth,
    requireRole("admin"),
    async (_req, res) => {
        try {
            const { data, error } = await supabaseAdmin
                .from("agents")
                .select("*")
                .order("id");

            if (error) {
                return res.status(500).json({ error: error.message });
            }

            return res.json(data ?? []);
        } catch {
            return res.status(500).json({
                error: "Unable to load agents.",
            });
        }
    }
);

// Only Admins can update agent configuration.
agentsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const allowed = ["enabled", "mode"] as const;
            const patch: Record<string, unknown> = {};

            if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
                return res.status(400).json({
                    error: "Invalid update information.",
                });
            }

            for (const key of allowed) {
                if (key in req.body) {
                    patch[key] = req.body[key];
                }
            }

            if (Object.keys(patch).length === 0) {
                return res.status(400).json({
                    error: "No updatable fields provided.",
                });
            }

            if (
                "enabled" in patch &&
                typeof patch.enabled !== "boolean"
            ) {
                return res.status(400).json({
                    error: "Agent enabled must be true or false.",
                });
            }

            if (
                "mode" in patch &&
                patch.mode !== "auto" &&
                patch.mode !== "human_review"
            ) {
                return res.status(400).json({
                    error: "Invalid agent operating mode.",
                });
            }

            const { data, error } = await supabaseAdmin
                .from("agents")
                .update(patch)
                .eq("id", req.params.id)
                .select()
                .maybeSingle();

            if (error) {
                return res.status(500).json({ error: error.message });
            }

            if (!data) {
                return res.status(404).json({
                    error: "Agent not found.",
                });
            }

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                `Updated ${req.params.id} agent`,
                "agents"
            );

            return res.json(data);
        } catch {
            return res.status(500).json({
                error: "Unable to update agent.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// CONTENT CALENDAR
// ---------------------------------------------------------------------------

// Admins and Editors can view the calendar.
agentsRouter.get(
    "/calendar/current",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req, res) => {
        try {
            const theme = getMonthlyTheme();
            const upcomingSlots = getUpcomingPostSlots(14);

            const { data: scheduledPosts, error } = await supabaseAdmin
                .from("posts")
                .select(
                    "id, content, scheduled_for, status, platforms, media_url, external_ids"
                )
                .eq("status", "scheduled")
                .gte("scheduled_for", new Date().toISOString())
                .order("scheduled_for")
                .limit(20);

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            return res.json({
                theme,
                upcomingSlots,
                scheduledPosts: scheduledPosts ?? [],
                programAreas: CORE_PROGRAM_AREAS,
                allMonths: MONTHLY_THEMES.map((month) => ({
                    monthName: month.monthName,
                    programArea: month.programArea,
                })),
            });
        } catch (e: any) {
            return res.status(500).json({
                error: e.message || "Failed to load calendar.",
            });
        }
    }
);

// Generating a calendar plan can trigger publishing.
// Therefore, this action is Admin-only.
agentsRouter.post(
    "/calendar/plan",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const raw = Number(req.body?.daysAhead ?? 7);

        const daysAhead = Number.isFinite(raw)
            ? Math.max(1, Math.min(30, Math.floor(raw)))
            : 7;

        try {
            const result = await runSchedulerTick(daysAhead);

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                `Generated content plan (${result.planned} scheduled, ${result.published} published)`,
                "agents"
            );

            return res.json(result);
        } catch (e: any) {
            return res.status(500).json({
                error: e.message || "Failed to generate plan.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// SCHEDULER CONTROLS
// ---------------------------------------------------------------------------

// Scheduler status is Admin-only.
agentsRouter.get(
    "/scheduler/status",
    requireAuth,
    requireRole("admin"),
    (_req, res) => {
        return res.json(getSchedulerStatus());
    }
);

// Only Admins can start the scheduler.
agentsRouter.post(
    "/scheduler/start",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const state = startAutoScheduler();

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Started auto-scheduler",
                "agents"
            );

            return res.json(state);
        } catch (e: any) {
            return res.status(500).json({
                error: e.message || "Unable to start scheduler.",
            });
        }
    }
);

// Only Admins can stop the scheduler.
agentsRouter.post(
    "/scheduler/stop",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const state = stopAutoScheduler();

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Stopped auto-scheduler",
                "agents"
            );

            return res.json(state);
        } catch (e: any) {
            return res.status(500).json({
                error: e.message || "Unable to stop scheduler.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// CONTENT CREATOR AGENT
// ---------------------------------------------------------------------------

// Admins and Editors can generate content drafts.
// Draft generation does not publish anything.
agentsRouter.post(
    "/content/draft",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const { theme, tone } = req.body || {};

        if (!theme || typeof theme !== "string" || !theme.trim()) {
            return res.status(400).json({
                error: "A valid content theme is required.",
            });
        }

        if (!aiEnabled()) {
            return res.json({
                content: `We are grateful for our community. ${theme}\n\n#HealingHearts #Hope`,
                note: "AI provider not configured — fallback template used.",
            });
        }

        try {
            const content = await draftPost(theme.trim(), tone);

            return res.json({
                content,
                status: "draft",
                automatically_published: false,
            });
        } catch (e: any) {
            return res.status(502).json({
                error: e.message || "Content generation failed.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// PUBLISHING AGENT
// ---------------------------------------------------------------------------

// Manual publishing is Admin-only.
// Automatic scheduled publishing remains handled by autoScheduler.ts.
agentsRouter.post(
    "/publishing/run",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const result = await publishDuePosts();

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Ran publishing agent",
                "agents"
            );

            return res.json(result);
        } catch (e: any) {
            const msg = String(e?.message || "");

            if (/emergency stop/i.test(msg)) {
                return res.status(423).json({ error: msg });
            }

            if (/auto-publish is off/i.test(msg)) {
                return res.status(409).json({ error: msg });
            }

            if (/agent disabled/i.test(msg)) {
                return res.status(409).json({ error: msg });
            }

            return res.status(500).json({
                error: msg || "Publishing failed.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// ENGAGEMENT AGENT
// ---------------------------------------------------------------------------

// Manual engagement runs are Admin-only.
// Sensitive comments must never receive automatic replies.
agentsRouter.post(
    "/engagement/run",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const { data: settings, error: settingsError } =
                await supabaseAdmin
                    .from("settings")
                    .select("*")
                    .eq("id", 1)
                    .single();

            if (settingsError) {
                return res.status(500).json({
                    error: settingsError.message,
                });
            }

            if (!settings?.auto_reply) {
                return res.status(409).json({
                    error: "Auto-reply is OFF.",
                });
            }

            const { data: engagementAgent, error: agentError } =
                await supabaseAdmin
                    .from("agents")
                    .select("enabled")
                    .eq("id", "engagement")
                    .maybeSingle();

            if (agentError) {
                return res.status(500).json({
                    error: agentError.message,
                });
            }

            if (!engagementAgent?.enabled) {
                return res.status(409).json({
                    error: "Engagement agent is disabled.",
                });
            }

            const { data: comments, error: fetchErr } =
                await supabaseAdmin
                    .from("comments")
                    .select("*")
                    .eq("status", "new");

            if (fetchErr) {
                return res.status(500).json({
                    error: fetchErr.message,
                });
            }

            const results: Array<{
                id: string;
                action: string;
            }> = [];

            for (const comment of comments ?? []) {
                const category = classifyComment(comment.message || "");

                const sensitive =
                    shouldEscalate(category) ||
                    isSensitiveStoredCategory(comment.category);

                const escalate =
                    sensitive || settings.emergency_stop === true;

                // Sensitive comments are escalated, never auto-replied to.
                if (escalate) {
                    const { error: updateError } = await supabaseAdmin
                        .from("comments")
                        .update({
                            status: "escalated",
                            category,
                            assigned_to: "Alex Admin",
                            reply: null,
                        })
                        .eq("id", comment.id);

                    if (updateError) {
                        results.push({
                            id: comment.id,
                            action: "skipped",
                        });
                        continue;
                    }

                    results.push({
                        id: comment.id,
                        action: "escalated",
                    });

                    continue;
                }

                // Only routine comments can reach this section.
                try {
                    const reply = aiEnabled()
                        ? await draftReply(comment.message, category)
                        : "Thank you so much! 💛";

                    const { error: updateError } = await supabaseAdmin
                        .from("comments")
                        .update({
                            status: "auto_replied",
                            category,
                            reply,
                        })
                        .eq("id", comment.id);

                    if (updateError) {
                        results.push({
                            id: comment.id,
                            action: "skipped",
                        });
                        continue;
                    }

                    results.push({
                        id: comment.id,
                        action: "auto_replied",
                    });
                } catch {
                    results.push({
                        id: comment.id,
                        action: "skipped",
                    });
                }
            }

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Ran engagement agent",
                "agents"
            );

            return res.json({
                processed: results.length,
                results,
            });
        } catch (e: any) {
            return res.status(500).json({
                error: e.message || "Engagement run failed.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// ANALYTICS AGENT
// ---------------------------------------------------------------------------

// Admins and Editors can generate read-only analytics insights.
agentsRouter.post(
    "/analytics/insight",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req, res) => {
        try {
            const { data: posts, error: postsError } =
                await supabaseAdmin
                    .from("posts")
                    .select("metrics, platforms, status");

            if (postsError) {
                return res.status(500).json({
                    error: postsError.message,
                });
            }

            const { data: accounts, error: accountsError } =
                await supabaseAdmin
                    .from("accounts")
                    .select("platform, followers");

            if (accountsError) {
                return res.status(500).json({
                    error: accountsError.message,
                });
            }

            if (!aiEnabled()) {
                return res.json({
                    insight:
                        "• Post 3–5x/week to keep reach warm.\n" +
                        "• Reuse top-performing formats from the last 30 days.\n" +
                        "• Follow up on escalated comments within 24h.",
                    note: "AI provider not configured — fallback used.",
                });
            }

            const insight = await analyticsInsight({
                posts: posts ?? [],
                accounts: accounts ?? [],
            });

            return res.json({ insight });
        } catch (e: any) {
            return res.status(502).json({
                error: e.message || "Insight generation failed.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// AUTO-START SCHEDULER
// ---------------------------------------------------------------------------
// Preserve automatic scheduling.
// This runs an immediate tick, then hourly.
// Idempotent — safe to call twice.
//
// Manual scheduler controls remain Admin-only.
// Editors cannot manually trigger publishing.
startAutoScheduler();
