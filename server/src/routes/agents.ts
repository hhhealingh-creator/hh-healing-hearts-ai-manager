import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { aiEnabled, analyticsInsight, draftPost } from "../lib/ai.js";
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
// AGENTS CRUD
// ---------------------------------------------------------------------------

agentsRouter.get("/", requireAuth, async (_req, res) => {
    const { data, error } = await supabaseAdmin
        .from("agents")
        .select("*")
        .order("id");
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
});

agentsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const allowed = ["enabled", "mode"] as const;
        const patch: Record<string, unknown> = {};
        for (const k of allowed) if (k in req.body) patch[k] = req.body[k];

        if (Object.keys(patch).length === 0) {
            return res.status(400).json({ error: "No updatable fields provided." });
        }

        const { data, error } = await supabaseAdmin
            .from("agents")
            .update(patch)
            .eq("id", req.params.id)
            .select()
            .maybeSingle();

        if (error) return res.status(500).json({ error: error.message });
        if (!data) return res.status(404).json({ error: "Agent not found." });

        await logActivity(
            req.user!.display_name || "user",
            req.user!.role,
            `Updated ${req.params.id} agent`,
            "agents"
        );
        return res.json(data);
    }
);

// ---------------------------------------------------------------------------
// CONTENT CALENDAR
// ---------------------------------------------------------------------------

agentsRouter.get("/calendar/current", requireAuth, async (_req, res) => {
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

        if (error) return res.status(500).json({ error: error.message });

        return res.json({
            theme,
            upcomingSlots,
            scheduledPosts: scheduledPosts ?? [],
            programAreas: CORE_PROGRAM_AREAS,
            allMonths: MONTHLY_THEMES.map((m) => ({
                monthName: m.monthName,
                programArea: m.programArea,
            })),
        });
    } catch (e: any) {
        return res
            .status(500)
            .json({ error: e.message || "Failed to load calendar." });
    }
});

agentsRouter.post(
    "/calendar/plan",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const raw = Number(req.body?.daysAhead ?? 7);
        const daysAhead = Number.isFinite(raw)
            ? Math.max(1, Math.min(30, Math.floor(raw)))
            : 7;

        try {
            const result = await runSchedulerTick(daysAhead);
            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                `Generated content plan (${result.planned} scheduled, ${result.published} published)`,
                "agents"
            );
            return res.json(result);
        } catch (e: any) {
            return res
                .status(500)
                .json({ error: e.message || "Failed to generate plan." });
        }
    }
);

// ---------------------------------------------------------------------------
// SCHEDULER CONTROLS
// ---------------------------------------------------------------------------

agentsRouter.get("/scheduler/status", requireAuth, (_req, res) => {
    return res.json(getSchedulerStatus());
});

agentsRouter.post(
    "/scheduler/start",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const state = startAutoScheduler();
            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Started auto-scheduler",
                "agents"
            );
            return res.json(state);
        } catch (e: any) {
            return res.status(500).json({ error: e.message });
        }
    }
);

agentsRouter.post(
    "/scheduler/stop",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const state = stopAutoScheduler();
            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Stopped auto-scheduler",
                "agents"
            );
            return res.json(state);
        } catch (e: any) {
            return res.status(500).json({ error: e.message });
        }
    }
);

// ---------------------------------------------------------------------------
// CONTENT CREATOR AGENT
// ---------------------------------------------------------------------------

agentsRouter.post(
    "/content/draft",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const { theme, tone } = req.body || {};
        if (!theme) return res.status(400).json({ error: "theme required" });

        if (!aiEnabled()) {
            return res.json({
                content: `We are grateful for our community. ${theme}\n\n#HealingHearts #Hope`,
                note: "AI provider not configured — fallback template used.",
            });
        }

        try {
            const content = await draftPost(theme, tone);
            return res.json({ content });
        } catch (e: any) {
            return res.status(502).json({ error: e.message });
        }
    }
);

// ---------------------------------------------------------------------------
// PUBLISHING AGENT
// ---------------------------------------------------------------------------

agentsRouter.post(
    "/publishing/run",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const result = await publishDuePosts();
            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Ran publishing agent",
                "agents"
            );
            return res.json(result);
        } catch (e: any) {
            const msg = String(e?.message || "");
            // Map domain-specific errors to meaningful statuses
            if (/emergency stop/i.test(msg))
                return res.status(423).json({ error: msg });
            if (/auto-publish is off/i.test(msg))
                return res.status(409).json({ error: msg });
            if (/agent disabled/i.test(msg))
                return res.status(409).json({ error: msg });
            return res.status(500).json({ error: msg || "Publishing failed." });
        }
    }
);

// ---------------------------------------------------------------------------
// ENGAGEMENT AGENT
// ---------------------------------------------------------------------------

agentsRouter.post(
    "/engagement/run",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const { data: settings } = await supabaseAdmin
                .from("settings")
                .select("*")
                .eq("id", 1)
                .single();

            if (!settings?.auto_reply) {
                return res.status(409).json({ error: "Auto-reply is OFF." });
            }

            const { data: comments, error: fetchErr } = await supabaseAdmin
                .from("comments")
                .select("*")
                .eq("status", "new");

            if (fetchErr) {
                return res.status(500).json({ error: fetchErr.message });
            }

            const results: Array<{ id: string; action: string }> = [];

            for (const c of comments ?? []) {
                const category = classifyComment(c.message);
                const escalate =
                    shouldEscalate(category) || settings.emergency_stop;

                if (escalate) {
                    await supabaseAdmin
                        .from("comments")
                        .update({
                            status: "escalated",
                            category,
                            assigned_to: "Alex Admin",
                        })
                        .eq("id", c.id);
                    results.push({ id: c.id, action: "escalated" });
                    continue;
                }

                try {
                    const { draftReply } = await import("../lib/ai.js");
                    const reply = aiEnabled()
                        ? await draftReply(c.message, category)
                        : "Thank you so much! 💛";

                    await supabaseAdmin
                        .from("comments")
                        .update({ status: "auto_replied", category, reply })
                        .eq("id", c.id);
                    results.push({ id: c.id, action: "auto_replied" });
                } catch {
                    results.push({ id: c.id, action: "skipped" });
                }
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Ran engagement agent",
                "agents"
            );
            return res.json({ processed: results.length, results });
        } catch (e: any) {
            return res
                .status(500)
                .json({ error: e.message || "Engagement run failed." });
        }
    }
);

// ---------------------------------------------------------------------------
// ANALYTICS AGENT
// ---------------------------------------------------------------------------

agentsRouter.post(
    "/analytics/insight",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const { data: posts } = await supabaseAdmin
                .from("posts")
                .select("metrics, platforms, status");
            const { data: accounts } = await supabaseAdmin
                .from("accounts")
                .select("platform, followers");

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
            return res
                .status(502)
                .json({ error: e.message || "Insight generation failed." });
        }
    }
);

// ---------------------------------------------------------------------------
// AUTO-START SCHEDULER
// ---------------------------------------------------------------------------
// Runs an immediate tick, then hourly. Idempotent — safe to call twice.
startAutoScheduler();