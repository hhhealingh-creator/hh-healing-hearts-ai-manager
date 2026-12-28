
import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

import {
    aiEnabled,
    analyticsInsight,
    draftPost,
    draftReply,
} from "../lib/ai.js";

import {
    classifyComment,
    shouldEscalate,
} from "../lib/classify.js";

import {
    logActivity,
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

import {
    publishDuePosts,
    startAutoScheduler,
    stopAutoScheduler,
    getSchedulerStatus,
    planCalendarMonth,
} from "../lib/autoScheduler.js";

import {
    getUpcomingPostSlots,
    getCalendarConfig,
    saveCalendarConfig,
    getCalendarEventsForMonth,
    getAllCoreValues,
    MONTHS,
    type MonthlyTheme,
} from "../lib/contentCalendar.js";

export const agentsRouter = Router();

// ============================================================================
// HELPERS
// ============================================================================

function isSensitiveStoredCategory(category: unknown): boolean {
    const value = String(category ?? "").toLowerCase();

    return /crisis|medical|health|complaint|donat|fundrais|beneficiar|client|case/.test(
        value
    );
}

function getSelectedCalendarDate(
    yearValue: unknown,
    monthIndexValue: unknown
): {
    year: number;
    monthIndex: number;
    date: Date;
} {
    const now = new Date();

    const year =
        yearValue === undefined ||
            yearValue === null ||
            yearValue === ""
            ? now.getUTCFullYear()
            : Number(yearValue);

    const monthIndex =
        monthIndexValue === undefined ||
            monthIndexValue === null ||
            monthIndexValue === ""
            ? now.getUTCMonth()
            : Number(monthIndexValue);

    if (!Number.isInteger(year) || year < 2000 || year > 2200) {
        throw new Error("Invalid calendar year.");
    }

    if (
        !Number.isInteger(monthIndex) ||
        monthIndex < 0 ||
        monthIndex > 11
    ) {
        throw new Error(
            "Invalid month index. Use a value between 0 and 11."
        );
    }

    return {
        year,
        monthIndex,
        date: new Date(Date.UTC(year, monthIndex, 1)),
    };
}

function getCalendarMonths(
    config: MonthlyTheme[]
): MonthlyTheme[] {
    return Array.isArray(config) && config.length === 12
        ? config
        : MONTHS.map((month) => ({ month, programArea: "", theme: "", event: "", hashtags: [], postDays: [1, 3, 5], postHour: 10, dayThemes: {} }));
}

/**
 * Build a calendar month with all its event records.
 *
 * Event rows are loaded from Supabase for the requested year and month.
 * December = 11.
 */
async function buildCalendarMonth(
    month: MonthlyTheme,
    monthIndex: number,
    year: number
) {
    const monthEvents = await getCalendarEventsForMonth(year, monthIndex);

    return {
        monthIndex,
        monthName: month.month,

        programArea: month.programArea,

        // Backward compatibility.
        event: month.event,
        theme: month.theme,

        themes: month.theme
            ? month.theme.split(" | ").filter(Boolean)
            : [],

        hashtags: month.hashtags,
        postDays: month.postDays,
        postHour: month.postHour,
        dayThemes: month.dayThemes,

        // Individual events for this month.
        events: monthEvents,
    };
}

// ============================================================================
// AGENTS CRUD
// ============================================================================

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
                return res.status(500).json({
                    error: error.message,
                });
            }

            return res.json(data ?? []);
        } catch {
            return res.status(500).json({
                error: "Unable to load agents.",
            });
        }
    }
);

agentsRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const allowed = ["enabled", "mode"] as const;
            const patch: Record<string, unknown> = {};

            if (
                !req.body ||
                typeof req.body !== "object" ||
                Array.isArray(req.body)
            ) {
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
                return res.status(500).json({
                    error: error.message,
                });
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

// ============================================================================
// CONTENT CALENDAR
// ============================================================================

agentsRouter.get(
    "/calendar/current",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const selected = getSelectedCalendarDate(
                req.query.year,
                req.query.monthIndex
            );

            const { year, monthIndex } = selected;
            const [config, upcomingSlots] = await Promise.all([
                getCalendarConfig(year),
                getUpcomingPostSlots(14),
            ]);

            const months = getCalendarMonths(config);
            const selectedTheme = months[monthIndex];
            const monthName = selectedTheme?.month || MONTHS[monthIndex];

            // Build all 12 months with their individual events.
            const calendarMonths = await Promise.all(
                months.map((month, index) => buildCalendarMonth(month, index, year))
            );

            const selectedMonth =
                calendarMonths[monthIndex];

            if (!selectedMonth) {
                return res.status(404).json({
                    error: "Selected calendar month was not found.",
                });
            }

            // Get scheduled posts for the selected month.
            const monthStart = new Date(
                Date.UTC(year, monthIndex, 1)
            );

            const nextMonthStart = new Date(
                Date.UTC(year, monthIndex + 1, 1)
            );

            const {
                data: scheduledPosts,
                error,
            } = await supabaseAdmin
                .from("posts")
                .select(
                    "id, content, scheduled_for, status, platforms, media_url, external_ids"
                )
                .eq("status", "scheduled")
                .gte(
                    "scheduled_for",
                    monthStart.toISOString()
                )
                .lt(
                    "scheduled_for",
                    nextMonthStart.toISOString()
                )
                .order("scheduled_for", {
                    ascending: true,
                })
                .limit(200);

            if (error) {
                return res.status(500).json({
                    error: error.message,
                });
            }

            // Log the number of events returned for debugging.
            console.log(
                `[HH CALENDAR] ${monthName} ${year}:`,
                selectedMonth.events.length,
                "events returned"
            );

            return res.json({
                success: true,

                year,
                monthIndex,

                theme: {
                    ...selectedMonth,
                    theme: selectedTheme?.theme ?? selectedMonth.theme,
                    events: selectedMonth.events,
                },

                // Expose the selected month's events at the top level.
                // The frontend calendar normalizer reads data.events /
                // data.calendarEvents, while older clients can continue
                // reading data.theme.events.
                events: selectedMonth.events,
                calendarEvents: selectedMonth.events,

                months: calendarMonths,

                upcomingSlots: upcomingSlots ?? [],

                scheduledPosts: scheduledPosts ?? [],

                programAreas: await getAllCoreValues(),

                allMonths: calendarMonths,
            });

        } catch (e: any) {
            console.error(
                "[HH CALENDAR] Failed to load calendar:",
                e
            );

            return res.status(400).json({
                success: false,
                error:
                    e.message ||
                    "Failed to load calendar.",
            });
        }
    }
);

// ============================================================================
// SAVE MONTHLY CALENDAR SETTINGS
// ============================================================================

agentsRouter.put(
    "/calendar/config",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const months = Array.isArray(req.body)
                ? req.body
                : req.body?.months;

            if (!Array.isArray(months)) {
                return res.status(400).json({
                    error: "The calendar months field must be an array.",
                });
            }

            if (months.length !== 12) {
                return res.status(400).json({
                    error: "The calendar must contain exactly 12 months.",
                });
            }

            const savedConfig = await saveCalendarConfig(
                months as MonthlyTheme[]
            );

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                "Updated monthly content calendar settings",
                "agents"
            );

            return res.json({
                success: true,
                message: "Calendar settings saved successfully.",
                calendar: savedConfig,
                months: savedConfig,
            });

        } catch (e: any) {
            console.error(
                "[HH CALENDAR] Failed to save calendar settings:",
                e
            );

            return res.status(500).json({
                error:
                    e.message ||
                    "Unable to save calendar settings.",
            });
        }
    }
);

// ============================================================================
// GENERATE MONTHLY CALENDAR PLAN
// ============================================================================

agentsRouter.post(
    "/calendar/plan",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const selected = getSelectedCalendarDate(
                req.body?.year,
                req.body?.monthIndex
            );

            const { year, monthIndex } = selected;

            const result = await planCalendarMonth(
                year,
                monthIndex
            );

            await logActivity(
                req.user!.display_name || "Admin",
                req.user!.role,
                [
                    `Generated monthly content plan for ${year}-${String(monthIndex + 1).padStart(2, "0")}`,
                    `planned: ${result.planned}`,
                    `skipped: ${result.skipped}`,
                    `failed: ${result.failed}`,
                ].join(" | "),
                "agents"
            );

            return res.json({
                success: true,
                message: "Monthly content plan completed.",
                ...result,
            });

        } catch (e: any) {
            console.error(
                "[HH CALENDAR] Monthly planning failed:",
                e
            );

            return res.status(500).json({
                success: false,
                error:
                    e.message ||
                    "Failed to generate monthly content plan.",
            });
        }
    }
);

// ============================================================================
// SCHEDULER CONTROLS
// ============================================================================

agentsRouter.get(
    "/scheduler/status",
    requireAuth,
    requireRole("admin"),
    (_req, res) => {
        return res.json(getSchedulerStatus());
    }
);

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
                error:
                    e.message ||
                    "Unable to start scheduler.",
            });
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
                req.user!.display_name || "Admin",
                req.user!.role,
                "Stopped auto-scheduler",
                "agents"
            );

            return res.json(state);
        } catch (e: any) {
            return res.status(500).json({
                error:
                    e.message ||
                    "Unable to stop scheduler.",
            });
        }
    }
);

// ============================================================================
// CONTENT CREATOR AGENT
// ============================================================================

agentsRouter.post(
    "/content/draft",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const { theme, tone } = req.body || {};

        if (
            !theme ||
            typeof theme !== "string" ||
            !theme.trim()
        ) {
            return res.status(400).json({
                error: "A valid content theme is required.",
            });
        }

        if (!aiEnabled()) {
            return res.json({
                content:
                    `We are grateful for our community. ${theme}\n\n#HealingHearts #Hope`,
                note:
                    "AI provider not configured — fallback template used.",
            });
        }

        try {
            const content = await draftPost(
                theme.trim(),
                tone
            );

            return res.json({
                content,
                status: "draft",
                automatically_published: false,
            });
        } catch (e: any) {
            return res.status(502).json({
                error:
                    e.message ||
                    "Content generation failed.",
            });
        }
    }
);

// ============================================================================
// PUBLISHING AGENT
// ============================================================================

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
                return res.status(423).json({
                    error: msg,
                });
            }

            if (/auto-publish is off/i.test(msg)) {
                return res.status(409).json({
                    error: msg,
                });
            }

            if (/agent disabled/i.test(msg)) {
                return res.status(409).json({
                    error: msg,
                });
            }

            return res.status(500).json({
                error: msg || "Publishing failed.",
            });
        }
    }
);

// ============================================================================
// ENGAGEMENT AGENT
// ============================================================================

agentsRouter.post(
    "/engagement/run",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const {
                data: settings,
                error: settingsError,
            } = await supabaseAdmin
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

            const {
                data: engagementAgent,
                error: agentError,
            } = await supabaseAdmin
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

            const {
                data: comments,
                error: fetchErr,
            } = await supabaseAdmin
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
                const category = classifyComment(
                    comment.message || ""
                );

                const sensitive =
                    shouldEscalate(category) ||
                    isSensitiveStoredCategory(comment.category);

                const escalate =
                    sensitive ||
                    settings.emergency_stop === true;

                if (escalate) {
                    const { error: updateError } =
                        await supabaseAdmin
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

                try {
                    const reply = aiEnabled()
                        ? await draftReply(
                            comment.message,
                            category
                        )
                        : "Thank you so much! 💛";

                    const { error: updateError } =
                        await supabaseAdmin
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
                error:
                    e.message ||
                    "Engagement run failed.",
            });
        }
    }
);

// ============================================================================
// ANALYTICS AGENT
// ============================================================================

agentsRouter.post(
    "/analytics/insight",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req, res) => {
        try {
            const {
                data: posts,
                error: postsError,
            } = await supabaseAdmin
                .from("posts")
                .select("metrics, platforms, status");

            if (postsError) {
                return res.status(500).json({
                    error: postsError.message,
                });
            }

            const {
                data: accounts,
                error: accountsError,
            } = await supabaseAdmin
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
                    note:
                        "AI provider not configured — fallback used.",
                });
            }

            const insight = await analyticsInsight({
                posts: posts ?? [],
                accounts: accounts ?? [],
            });

            return res.json({ insight });
        } catch (e: any) {
            return res.status(502).json({
                error:
                    e.message ||
                    "Insight generation failed.",
            });
        }
    }
);

// ============================================================================
// AUTO-START SCHEDULER
// ============================================================================

startAutoScheduler();
