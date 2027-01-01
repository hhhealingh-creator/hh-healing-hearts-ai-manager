
import { Router } from "express";
import express from "express";
import { z } from "zod";
import path from "path";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "../lib/supabase.js";
import { analyzeRawPhoto, aiEnabled } from "../lib/ai.js";
import { getUpcomingPostSlots } from "../lib/contentCalendar.js";
import {
    logActivity,
    requireAuth,
    requireRole
} from "../middleware/auth.js";

export const rawPhotosRouter = Router();

const RAW_PHOTO_BUCKET =
    process.env.RAW_PHOTO_BUCKET || "raw-photos";

const settingsSelect =
    "photo_publishing_mode,photo_auto_publish_enabled,photo_auto_publish_platforms,photo_max_per_day,auto_publish,emergency_stop" as const;

const ALLOWED_MIME = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
];

const MAX_FILE_BYTES = 10 * 1024 * 1024;

type CoreValueRow = {
    key: string;
    title?: string;
};

/* ------------------------------------------------------------------ */
/* CORE VALUE DIRECTORY VALIDATION                                    */
/* ------------------------------------------------------------------ */

async function getActiveCoreValues(): Promise<CoreValueRow[]> {
    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key,title")
        .eq("is_active", true)
        .order("display_order", { ascending: true });

    if (error) {
        throw new Error(
            `Unable to load active core values: ${error.message}`
        );
    }

    return (data ?? []) as CoreValueRow[];
}

async function isActiveCoreValueKey(
    key: string
): Promise<boolean> {
    if (!key || typeof key !== "string") {
        return false;
    }

    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key")
        .eq("key", key)
        .eq("is_active", true)
        .maybeSingle();

    if (error) {
        throw new Error(
            `Unable to validate core value: ${error.message}`
        );
    }

    return Boolean(data);
}

/* ------------------------------------------------------------------ */
/* RAW-BINARY UPLOAD MIDDLEWARE                                        */
/* ------------------------------------------------------------------ */

const rawImageParser = express.raw({
    type: () => true,
    limit: MAX_FILE_BYTES
});

function rawImageMiddleware(
    req: any,
    res: any,
    next: any
) {
    rawImageParser(req, res, (err: any) => {
        if (!err) {
            return next();
        }

        if (
            err?.type === "entity.too.large" ||
            err?.status === 413
        ) {
            return res.status(413).json({
                error: "File exceeds the 10 MB limit."
            });
        }

        return res.status(400).json({
            error: err?.message || "Upload failed."
        });
    });
}

/* ------------------------------------------------------------------ */
/* GET /raw-photos/core-values                                        */
/* ------------------------------------------------------------------ */

rawPhotosRouter.get(
    "/core-values",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (_req, res) => {
        try {
            // Do not allow browsers or proxies to reuse an empty/stale directory response.
            res.set({
                "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
                "Pragma": "no-cache",
                "Expires": "0"
            });

            // Diagnostic logging: never log the service-role key itself.
            console.log("[CORE VALUES DEBUG]", {
                supabaseUrl: process.env.SUPABASE_URL,
                hasServiceKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)
            });

            const { data, error, count } = await supabaseAdmin
                .schema("public")
                .from("core_values")
                .select("key,title,is_active,description,icon,display_order", {
                    count: "exact"
                })
                .eq("is_active", true)
                .order("display_order", { ascending: true });

            console.log("[CORE VALUES QUERY RESULT]", {
                count,
                returnedRows: data?.length,
                data,
                error: error?.message
            });

            if (error) {
                console.error(
                    "[RAW PHOTOS CORE VALUES ERROR]",
                    error
                );

                return res.status(500).json({
                    error: "Unable to load core value directories.",
                    details: error.message
                });
            }

            const coreValues = (data ?? [])
                .filter(
                    (item) =>
                        typeof item.key === "string" &&
                        item.key.trim().length > 0
                )
                .map((item) => ({
                    key: item.key.trim(),
                    title: item.title || item.key.trim(),
                    description: item.description ?? null,
                    icon: item.icon ?? null,
                    display_order: item.display_order ?? null
                }));

            return res.json({ coreValues });
        } catch (error: any) {
            console.error(
                "GET /raw-photos/core-values error:",
                error
            );

            return res.status(500).json({
                error:
                    error?.message ||
                    "Unable to load core value directories."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* GET /raw-photos                                                     */
/* ------------------------------------------------------------------ */

rawPhotosRouter.get(
    "/",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (req, res) => {
        try {
            const coreValue =
                typeof req.query.core_value === "string"
                    ? req.query.core_value.trim()
                    : undefined;

            if (coreValue) {
                const valid =
                    await isActiveCoreValueKey(coreValue);

                if (!valid) {
                    const available =
                        await getActiveCoreValues();

                    return res.status(400).json({
                        error: "Invalid core value directory.",
                        received: coreValue,
                        available_core_values:
                            available.map((item) => item.key)
                    });
                }
            }

            let query = supabaseAdmin
                .from("photo_library")
                .select("*")
                .order("created_at", {
                    ascending: false
                })
                .limit(500);

            if (coreValue) {
                query = query.eq("core_value", coreValue);
            }

            if (req.user!.role === "viewer") {
                query = query.in("status", [
                    "scheduled",
                    "published"
                ]);
            }

            const [
                { data: photos, error },
                {
                    data: settings,
                    error: settingsError
                }
            ] = await Promise.all([
                query,
                supabaseAdmin
                    .from("settings")
                    .select(settingsSelect)
                    .eq("id", 1)
                    .single()
            ]);

            if (error) {
                return res.status(500).json({
                    error: error.message
                });
            }

            if (settingsError || !settings) {
                return res.status(500).json({
                    error:
                        settingsError?.message ||
                        "Unable to load photo publishing settings."
                });
            }

            return res.json({
                photos: photos ?? [],
                settings: {
                    photo_publishing_mode:
                        settings.photo_publishing_mode ?? "approval",

                    photo_auto_publish_enabled:
                        Boolean(
                            settings.photo_auto_publish_enabled
                        ),

                    photo_auto_publish_platforms:
                        settings.photo_auto_publish_platforms ??
                        ["facebook", "instagram"],

                    photo_max_per_day:
                        settings.photo_max_per_day ?? 2,

                    auto_publish:
                        Boolean(settings.auto_publish),

                    emergency_stop:
                        Boolean(settings.emergency_stop)
                }
            });
        } catch (error: any) {
            console.error(
                "GET /raw-photos error:",
                error
            );

            return res.status(500).json({
                error:
                    error?.message ||
                    "Unable to load raw photos."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* POST /raw-photos/upload                                             */
/* ------------------------------------------------------------------ */

rawPhotosRouter.post(
    "/upload",
    requireAuth,
    requireRole("admin"),
    rawImageMiddleware,
    async (req, res) => {
        let storageKey: string | null = null;
        let photoInserted = false;

        try {
            const buffer = (req as any).body;

            if (
                !Buffer.isBuffer(buffer) ||
                buffer.length === 0
            ) {
                return res.status(400).json({
                    error:
                        "No image data received. Send the file as the raw request body " +
                        "with a Content-Type of image/jpeg, image/png, image/webp or image/gif."
                });
            }

            const contentType = String(
                req.headers["content-type"] || ""
            )
                .split(";")[0]
                .trim()
                .toLowerCase();

            if (!ALLOWED_MIME.includes(contentType)) {
                return res.status(400).json({
                    error:
                        `Unsupported Content-Type "${contentType || "(none)"}". ` +
                        `Allowed: ${ALLOWED_MIME.join(", ")}`
                });
            }

            const headerCoreValue =
                typeof req.headers["x-core-value"] === "string"
                    ? req.headers["x-core-value"].trim()
                    : "";

            if (!headerCoreValue) {
                return res.status(400).json({
                    error: "Missing x-core-value header."
                });
            }

            const validCoreValue =
                await isActiveCoreValueKey(headerCoreValue);

            if (!validCoreValue) {
                const available =
                    await getActiveCoreValues();

                return res.status(400).json({
                    error:
                        "Invalid or inactive core value directory.",
                    received: headerCoreValue,
                    available_core_values:
                        available.map((item) => item.key)
                });
            }

            const coreValue = headerCoreValue;

            const encodedNameHeader =
                req.headers["x-file-name"];

            let originalFilename = "photo";

            if (
                typeof encodedNameHeader === "string" &&
                encodedNameHeader.length > 0
            ) {
                try {
                    originalFilename =
                        decodeURIComponent(encodedNameHeader);
                } catch {
                    originalFilename = encodedNameHeader;
                }
            }

            const fromName =
                path.extname(originalFilename);

            const fromMime =
                `.${contentType.split("/")[1] || "jpg"}`;

            const ext =
                (fromName || fromMime).toLowerCase();

            storageKey =
                `core-values/${coreValue}/${randomUUID()}${ext}`;

            const { error: storageError } =
                await supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .upload(storageKey, buffer, {
                        contentType,
                        upsert: false
                    });

            if (storageError) {
                storageKey = null;

                return res.status(500).json({
                    error:
                        `Storage upload failed: ${storageError.message}`
                });
            }

            const { data: publicUrlData } =
                supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .getPublicUrl(storageKey);

            const {
                data: photo,
                error: insertError
            } = await supabaseAdmin
                .from("photo_library")
                .insert({
                    storage_key: storageKey,
                    public_url: publicUrlData.publicUrl,
                    original_filename: originalFilename,
                    mime_type: contentType,
                    file_size: buffer.length,
                    core_value: coreValue,
                    status: "uploaded",
                    consent_confirmed: false,
                    privacy_reviewed: false,
                    approved_for_auto: false,
                    ai_requires_human_review: true
                })
                .select("*")
                .single();

            if (insertError) {
                await supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .remove([storageKey]);

                storageKey = null;

                return res.status(500).json({
                    error: insertError.message
                });
            }

            photoInserted = true;

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                `Uploaded core value photo (${coreValue})`,
                "raw_photo"
            );

            return res.status(201).json(photo);
        } catch (error: any) {
            console.error(
                "POST /raw-photos/upload error:",
                error
            );

            // Do not delete the uploaded file if its database
            // record was successfully created.
            if (storageKey && !photoInserted) {
                await supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .remove([storageKey])
                    .catch(() => undefined);
            }

            return res.status(500).json({
                error:
                    error?.message || "Photo upload failed."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* POST /raw-photos/:id/analyze                                        */
/* ------------------------------------------------------------------ */

rawPhotosRouter.post(
    "/:id/analyze",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        if (!aiEnabled()) {
            return res.status(503).json({
                error:
                    "AI photo analysis is not configured."
            });
        }

        const {
            data: photo,
            error
        } = await supabaseAdmin
            .from("photo_library")
            .select("*")
            .eq("id", req.params.id)
            .single();

        if (error || !photo) {
            return res.status(404).json({
                error: "Photo not found."
            });
        }

        try {
            const analysis =
                await analyzeRawPhoto(photo.public_url);

            const {
                data,
                error: updateError
            } = await supabaseAdmin
                .from("photo_library")
                .update({
                    ai_description: analysis.description,
                    ai_caption: analysis.caption,
                    ai_alt_text: analysis.alt_text,
                    ai_sensitive_flags:
                        analysis.sensitive_flags,
                    ai_requires_human_review:
                        analysis.requires_human_review,
                    status: "analyzed",
                    updated_at: new Date().toISOString()
                })
                .eq("id", photo.id)
                .select("*")
                .single();

            if (updateError) {
                return res.status(500).json({
                    error: updateError.message
                });
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                "Analyzed raw photo",
                "raw_photo"
            );

            return res.json(data);
        } catch (error: any) {
            console.error(
                "POST /raw-photos/:id/analyze error:",
                error
            );

            return res.status(502).json({
                error:
                    error?.message ||
                    "Photo analysis failed."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* PATCH /raw-photos/:id                                               */
/* ------------------------------------------------------------------ */

const photoPatchSchema = z.object({
    consent_confirmed: z.boolean().optional(),

    core_value:
        z.string().trim().min(1).nullable().optional(),

    privacy_reviewed: z.boolean().optional(),

    approved_for_auto: z.boolean().optional(),

    ai_caption:
        z.string().trim().min(1).max(5000).optional(),

    ai_alt_text:
        z.string().trim().max(1000).optional()
}).strict();

rawPhotosRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const parsed =
                photoPatchSchema.safeParse(req.body);

            if (!parsed.success) {
                return res.status(400).json({
                    error: "Invalid photo update.",
                    details: parsed.error.flatten()
                });
            }

            const patch: Record<string, unknown> = {
                updated_at: new Date().toISOString()
            };

            if (
                parsed.data.consent_confirmed !== undefined
            ) {
                patch.consent_confirmed =
                    parsed.data.consent_confirmed;
            }

            if (parsed.data.core_value !== undefined) {
                if (req.user!.role !== "admin") {
                    return res.status(403).json({
                        error:
                            "Only an administrator can move photos between core value directories."
                    });
                }

                if (parsed.data.core_value !== null) {
                    const valid =
                        await isActiveCoreValueKey(
                            parsed.data.core_value
                        );

                    if (!valid) {
                        const available =
                            await getActiveCoreValues();

                        return res.status(400).json({
                            error:
                                "Invalid or inactive core value directory.",
                            received: parsed.data.core_value,
                            available_core_values:
                                available.map(
                                    (item) => item.key
                                )
                        });
                    }
                }

                patch.core_value =
                    parsed.data.core_value;
            }

            if (parsed.data.ai_caption !== undefined) {
                patch.ai_caption =
                    parsed.data.ai_caption;
            }

            if (parsed.data.ai_alt_text !== undefined) {
                patch.ai_alt_text =
                    parsed.data.ai_alt_text;
            }

            if (req.user!.role === "admin") {
                if (
                    parsed.data.privacy_reviewed !== undefined
                ) {
                    patch.privacy_reviewed =
                        parsed.data.privacy_reviewed;
                }

                if (
                    parsed.data.approved_for_auto !== undefined
                ) {
                    patch.approved_for_auto =
                        parsed.data.approved_for_auto;
                }
            } else if (
                parsed.data.privacy_reviewed !== undefined ||
                parsed.data.approved_for_auto !== undefined
            ) {
                return res.status(403).json({
                    error:
                        "Only an administrator can complete privacy review or approve automatic publishing."
                });
            }

            const {
                data,
                error
            } = await supabaseAdmin
                .from("photo_library")
                .update(patch)
                .eq("id", req.params.id)
                .select("*")
                .single();

            if (error) {
                return res.status(500).json({
                    error: error.message
                });
            }

            return res.json(data);
        } catch (error: any) {
            console.error(
                "PATCH /raw-photos error:",
                error
            );

            return res.status(500).json({
                error:
                    error?.message ||
                    "Unable to update photo."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* POST /raw-photos/:id/create-post                                    */
/* ------------------------------------------------------------------ */

rawPhotosRouter.post(
    "/:id/create-post",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        try {
            const bodySchema = z.object({
                content:
                    z.string().trim().min(1).max(5000).optional(),

                platforms: z.array(
                    z.enum(["facebook", "instagram"])
                ).min(1).max(2).optional()
            }).strict();

            const parsed =
                bodySchema.safeParse(req.body ?? {});

            if (!parsed.success) {
                return res.status(400).json({
                    error: "Invalid post details.",
                    details: parsed.error.flatten()
                });
            }

            const [
                {
                    data: photo,
                    error: photoError
                },
                {
                    data: settings,
                    error: settingsError
                }
            ] = await Promise.all([
                supabaseAdmin
                    .from("photo_library")
                    .select("*")
                    .eq("id", req.params.id)
                    .single(),

                supabaseAdmin
                    .from("settings")
                    .select(settingsSelect)
                    .eq("id", 1)
                    .single()
            ]);

            if (photoError || !photo) {
                return res.status(404).json({
                    error: "Photo not found."
                });
            }

            if (settingsError || !settings) {
                return res.status(500).json({
                    error:
                        settingsError?.message ||
                        "Unable to load publishing settings."
                });
            }

            if (
                !photo.ai_caption &&
                !parsed.data.content
            ) {
                return res.status(400).json({
                    error:
                        "Analyze the photo or provide a caption before creating a post."
                });
            }

            const content =
                parsed.data.content ?? photo.ai_caption;

            const platforms = [
                ...(parsed.data.platforms ??
                    ["facebook", "instagram"])
            ];

            if (
                platforms.includes("instagram") &&
                !photo.public_url
            ) {
                return res.status(400).json({
                    error:
                        "Instagram requires a photo."
                });
            }

            const automaticMode =
                settings.photo_publishing_mode === "automatic" &&
                settings.photo_auto_publish_enabled === true &&
                settings.auto_publish === true &&
                settings.emergency_stop !== true;

            const safeForAutomatic =
                photo.consent_confirmed === true &&
                photo.privacy_reviewed === true &&
                photo.approved_for_auto === true &&
                photo.ai_requires_human_review !== true &&
                (
                    !Array.isArray(photo.ai_sensitive_flags) ||
                    photo.ai_sensitive_flags.length === 0
                );

            let status: "scheduled" | "needs_review" =
                "needs_review";

            let scheduledFor: string | null = null;

            /* ------------------------------------------------------ */
            /* AUTOMATIC SCHEDULING                                    */
            /* ------------------------------------------------------ */

            if (automaticMode && safeForAutomatic) {
                const allowedPlatforms = (
                    settings.photo_auto_publish_platforms ??
                    ["facebook", "instagram"]
                ) as string[];

                const selectedPlatforms = platforms.filter(
                    (platform) =>
                        allowedPlatforms.includes(platform)
                );

                if (!selectedPlatforms.length) {
                    return res.status(400).json({
                        error:
                            "The selected platforms are not enabled for automatic photo publishing."
                    });
                }

                platforms.splice(
                    0,
                    platforms.length,
                    ...selectedPlatforms
                );

                const maxPerDay = Math.max(
                    1,
                    Math.min(
                        20,
                        Number(
                            settings.photo_max_per_day ?? 2
                        )
                    )
                );

                /*
                 * IMPORTANT:
                 * getUpcomingPostSlots() is asynchronous.
                 * PlannedSlot.scheduledAt is an ISO string,
                 * NOT a Date object and NOT scheduledFor.
                 */
                const slots =
                    await getUpcomingPostSlots(14);

                const {
                    data: occupiedRows,
                    error: occupiedError
                } = await supabaseAdmin
                    .from("posts")
                    .select("scheduled_for")
                    .eq("status", "scheduled")
                    .gte(
                        "scheduled_for",
                        new Date().toISOString()
                    );

                if (occupiedError) {
                    return res.status(500).json({
                        error: occupiedError.message
                    });
                }

                /*
                 * Convert occupied database timestamps
                 * into milliseconds for exact comparison.
                 */
                const occupied = new Set<number>(
                    (occupiedRows ?? [])
                        .map(
                            (row: {
                                scheduled_for: string | null
                            }) =>
                                row.scheduled_for
                                    ? new Date(
                                        row.scheduled_for
                                    ).getTime()
                                    : NaN
                        )
                        .filter(
                            (timestamp: number) =>
                                Number.isFinite(timestamp)
                        )
                );

                /*
                 * FIX:
                 * Use slot.scheduledAt from contentCalendar.ts.
                 */
                const freeSlot = slots.find((slot) => {
                    const slotTime = new Date(
                        slot.scheduledAt
                    ).getTime();

                    return (
                        Number.isFinite(slotTime) &&
                        !occupied.has(slotTime)
                    );
                });

                if (!freeSlot) {
                    return res.status(409).json({
                        error:
                            "No free publishing slot is available in the next 14 days."
                    });
                }

                const selectedSlotDate = new Date(
                    freeSlot.scheduledAt
                );

                if (
                    Number.isNaN(
                        selectedSlotDate.getTime()
                    )
                ) {
                    return res.status(500).json({
                        error:
                            "The selected calendar publishing slot has an invalid date."
                    });
                }

                /*
                 * Store the ISO timestamp in scheduled_for.
                 */
                scheduledFor =
                    selectedSlotDate.toISOString();

                /*
                 * Use UTC day boundaries because scheduledAt
                 * is generated with Date.UTC() in contentCalendar.ts.
                 */
                const dayStart = new Date(
                    Date.UTC(
                        selectedSlotDate.getUTCFullYear(),
                        selectedSlotDate.getUTCMonth(),
                        selectedSlotDate.getUTCDate(),
                        0,
                        0,
                        0,
                        0
                    )
                );

                const dayEnd = new Date(
                    dayStart.getTime() +
                    24 * 60 * 60 * 1000
                );

                /*
                 * Count raw-photo posts already scheduled
                 * for the selected UTC calendar day.
                 */
                const {
                    count,
                    error: countError
                } = await supabaseAdmin
                    .from("posts")
                    .select("id", {
                        count: "exact",
                        head: true
                    })
                    .contains("external_ids", {
                        source: "raw_photo"
                    })
                    .in("status", [
                        "scheduled",
                        "publishing",
                        "published"
                    ])
                    .gte(
                        "scheduled_for",
                        dayStart.toISOString()
                    )
                    .lt(
                        "scheduled_for",
                        dayEnd.toISOString()
                    );

                if (countError) {
                    return res.status(500).json({
                        error: countError.message
                    });
                }

                if ((count ?? 0) >= maxPerDay) {
                    return res.status(409).json({
                        error:
                            `The daily raw-photo publishing limit (${maxPerDay}) has been reached for the selected publishing day.`
                    });
                }

                status = "scheduled";
            }

            /* ------------------------------------------------------ */
            /* CREATE POST                                             */
            /* ------------------------------------------------------ */

            const {
                data: post,
                error: postError
            } = await supabaseAdmin
                .from("posts")
                .insert({
                    content,
                    platforms,
                    media_url: photo.public_url,
                    status,
                    scheduled_for: scheduledFor,
                    created_by: req.user!.id,
                    published_at: null,
                    external_ids: {
                        source: "raw_photo",
                        photo_id: photo.id,
                        original_storage_key:
                            photo.storage_key,
                        auto_queued:
                            status === "scheduled"
                    },
                    publish_error: null
                })
                .select("*")
                .single();

            if (postError) {
                return res.status(500).json({
                    error: postError.message
                });
            }

            const {
                error: photoUpdateError
            } = await supabaseAdmin
                .from("photo_library")
                .update({
                    status:
                        status === "scheduled"
                            ? "scheduled"
                            : "needs_review",
                    updated_at: new Date().toISOString()
                })
                .eq("id", photo.id);

            if (photoUpdateError) {
                console.error(
                    "Unable to update photo status after post creation:",
                    photoUpdateError
                );
            }

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                status === "scheduled"
                    ? "Queued raw photo for automatic publishing"
                    : "Submitted raw photo post for approval",
                "raw_photo"
            );

            return res.status(201).json({
                post,

                publishing_mode:
                    settings.photo_publishing_mode ?? "approval",

                automatic_queued:
                    status === "scheduled",

                message:
                    status === "scheduled"
                        ? "Photo post scheduled for automatic publishing."
                        : "Photo post submitted for administrator approval."
            });
        } catch (error: any) {
            console.error(
                "POST /raw-photos/:id/create-post error:",
                error
            );

            return res.status(500).json({
                error:
                    error?.message ||
                    "Unable to create photo post."
            });
        }
    }
);