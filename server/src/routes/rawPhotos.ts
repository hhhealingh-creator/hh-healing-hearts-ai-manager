
import { Router } from "express";
import express from "express";
import { z } from "zod";
import path from "path";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "../lib/supabase.js";
import { analyzeRawPhoto, aiEnabled } from "../lib/ai.js";
import { getUpcomingPostSlots } from "../lib/contentCalendar.js";
import { logActivity, requireAuth, requireRole } from "../middleware/auth.js";

export const rawPhotosRouter = Router();

const RAW_PHOTO_BUCKET = process.env.RAW_PHOTO_BUCKET || "raw-photos";

const settingsSelect =
    "photo_publishing_mode,photo_auto_publish_enabled,photo_auto_publish_platforms,photo_max_per_day,auto_publish,emergency_stop" as const;

async function isActiveCoreValueKey(key: string): Promise<boolean> {
    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key")
        .eq("key", key)
        .eq("is_active", true)
        .maybeSingle();
    if (error) throw new Error(`Unable to validate core value: ${error.message}`);
    return Boolean(data);
}

/* ------------------------------------------------------------------ */
/* Raw-binary upload middleware                                        */
/* ------------------------------------------------------------------ */

const ALLOWED_MIME = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
];

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const rawImageParser = express.raw({
    type: () => true,
    limit: MAX_FILE_BYTES
});

function rawImageMiddleware(req: any, res: any, next: any) {
    rawImageParser(req, res, (err: any) => {
        if (!err) return next();

        console.error("[RAW PHOTO PARSER ERROR]", {
            message: err?.message,
            type: err?.type,
            status: err?.status
        });

        if (err?.type === "entity.too.large" || err?.status === 413) {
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
/* Error helper                                                        */
/* ------------------------------------------------------------------ */

function getErrorDetails(error: any) {
    return {
        message: error?.message || "Unknown error",
        code: error?.code || null,
        details: error?.details || null,
        hint: error?.hint || null,
        status: error?.status || null
    };
}

/* ------------------------------------------------------------------ */
/* GET /raw-photos                                                     */
/* ------------------------------------------------------------------ */

rawPhotosRouter.get(
    "/",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (req, res) => {
        try {
            let query = supabaseAdmin
                .from("photo_library")
                .select("*")
                .order("created_at", { ascending: false })
                .limit(500);

            const coreValue =
                typeof req.query.core_value === "string"
                    ? req.query.core_value
                    : undefined;

            if (coreValue) {
                if (!(await isActiveCoreValueKey(coreValue))) {
                    return res.status(400).json({
                        error: "Invalid core value directory."
                    });
                }

                query = query.eq("core_value", coreValue);
            }

            if (req.user!.role === "viewer") {
                query = query.in("status", ["scheduled", "published"]);
            }

            const [
                { data: photos, error },
                { data: settings, error: settingsError }
            ] = await Promise.all([
                query,
                supabaseAdmin
                    .from("settings")
                    .select(settingsSelect)
                    .eq("id", 1)
                    .single()
            ]);

            if (error) {
                console.error("[RAW PHOTOS LIST ERROR]", getErrorDetails(error));

                return res.status(500).json({
                    error: error.message
                });
            }

            if (settingsError) {
                console.error(
                    "[RAW PHOTO SETTINGS ERROR]",
                    getErrorDetails(settingsError)
                );

                return res.status(500).json({
                    error: settingsError.message
                });
            }

            // Always derive the image URL from the current Storage bucket and
            // storage_key. This repairs stale/malformed public_url values in
            // older photo_library rows without changing the stored originals.
            const photosWithUrls = (photos ?? []).map((photo: any) => {
                const { data: urlData } = supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .getPublicUrl(photo.storage_key);

                return {
                    ...photo,
                    public_url: urlData?.publicUrl || photo.public_url || null,
                    image_url: urlData?.publicUrl || photo.public_url || null,
                };
            });

            return res.json({
                photos: photosWithUrls,
                settings: {
                    photo_publishing_mode:
                        settings.photo_publishing_mode ?? "approval",

                    photo_auto_publish_enabled:
                        Boolean(settings.photo_auto_publish_enabled),

                    photo_auto_publish_platforms:
                        settings.photo_auto_publish_platforms ??
                        ["facebook", "instagram"],

                    photo_max_per_day:
                        settings.photo_max_per_day ?? 2,

                    auto_publish: Boolean(settings.auto_publish),

                    emergency_stop: Boolean(settings.emergency_stop)
                }
            });
        } catch (error: any) {
            console.error(
                "[RAW PHOTOS LIST UNEXPECTED ERROR]",
                getErrorDetails(error)
            );

            return res.status(500).json({
                error: "Unable to load raw photos.",
                details: error?.message || "Unknown server error"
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
        let uploadStage = "request validation";
        let storageKey: string | null = null;
        let storageUploaded = false;

        try {
            const buffer = (req as any).body;

            if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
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
                    ? req.headers["x-core-value"]
                    : undefined;

            const parsed = z
                .object({ core_value: z.string().trim().min(1) })
                .safeParse({ core_value: headerCoreValue });

            if (!parsed.success) {
                return res.status(400).json({
                    error:
                        "Missing or invalid x-core-value header. Provide an active core value key from the core_values table."
                });
            }

            const coreValue = parsed.data.core_value;
            if (!(await isActiveCoreValueKey(coreValue))) {
                return res.status(400).json({ error: "The selected core value is not active or does not exist." });
            }

            const encodedNameHeader = req.headers["x-file-name"];

            let originalFilename = "photo";

            if (
                typeof encodedNameHeader === "string" &&
                encodedNameHeader.length > 0
            ) {
                try {
                    originalFilename = decodeURIComponent(encodedNameHeader);
                } catch {
                    originalFilename = encodedNameHeader;
                }
            }

            const fromName = path.extname(originalFilename);
            const fromMime = `.${contentType.split("/")[1] || "jpg"}`;
            const ext = (fromName || fromMime).toLowerCase();

            storageKey =
                `core-values/${coreValue}/${randomUUID()}${ext}`;

            /* ------------------------------------------------------ */
            /* Upload image to Supabase Storage                       */
            /* ------------------------------------------------------ */

            uploadStage = "Supabase Storage upload";

            console.log("[RAW PHOTO UPLOAD] Starting Storage upload", {
                bucket: RAW_PHOTO_BUCKET,
                storageKey,
                contentType,
                fileSize: buffer.length,
                coreValue
            });

            const { error: storageError } = await supabaseAdmin.storage
                .from(RAW_PHOTO_BUCKET)
                .upload(storageKey, buffer, {
                    contentType,
                    upsert: false
                });

            if (storageError) {
                console.error(
                    "[RAW PHOTO STORAGE ERROR]",
                    getErrorDetails(storageError)
                );

                return res.status(500).json({
                    error: "Storage upload failed.",
                    details: getErrorDetails(storageError)
                });
            }

            storageUploaded = true;

            console.log("[RAW PHOTO UPLOAD] Storage upload successful", {
                bucket: RAW_PHOTO_BUCKET,
                storageKey
            });

            /* ------------------------------------------------------ */
            /* Generate public URL                                    */
            /* ------------------------------------------------------ */

            uploadStage = "public URL generation";

            const { data: publicUrlData } = supabaseAdmin.storage
                .from(RAW_PHOTO_BUCKET)
                .getPublicUrl(storageKey);

            const publicUrl = publicUrlData?.publicUrl;

            if (!publicUrl) {
                throw new Error(
                    "Supabase did not return a public URL for the uploaded image."
                );
            }

            /* ------------------------------------------------------ */
            /* Insert photo metadata into photo_library               */
            /* ------------------------------------------------------ */

            uploadStage = "photo_library database insert";

            console.log(
                "[RAW PHOTO UPLOAD] Inserting photo metadata",
                {
                    storageKey,
                    coreValue,
                    fileSize: buffer.length
                }
            );

            const { data: photo, error: insertError } =
                await supabaseAdmin
                    .from("photo_library")
                    .insert({
                        storage_key: storageKey,
                        public_url: publicUrl,
                        original_filename: originalFilename,
                        mime_type: contentType,
                        file_size: buffer.length,
                        core_value: coreValue,
                        status: "uploaded",

                        // Consent and privacy must be reviewed manually.
                        consent_confirmed: false,
                        privacy_reviewed: false,
                        approved_for_auto: false,
                        ai_requires_human_review: true
                    })
                    .select("*")
                    .single();

            if (insertError) {
                console.error(
                    "[RAW PHOTO DATABASE INSERT ERROR]",
                    getErrorDetails(insertError)
                );

                /* Remove Storage file if database insert fails. */
                uploadStage = "Storage cleanup after database insert failure";

                const { error: cleanupError } =
                    await supabaseAdmin.storage
                        .from(RAW_PHOTO_BUCKET)
                        .remove([storageKey]);

                if (cleanupError) {
                    console.error(
                        "[RAW PHOTO STORAGE CLEANUP ERROR]",
                        getErrorDetails(cleanupError)
                    );
                } else {
                    storageUploaded = false;
                }

                return res.status(500).json({
                    error: "Photo metadata could not be saved to the database.",
                    details: getErrorDetails(insertError),
                    storageCleanup:
                        cleanupError
                            ? "Storage cleanup failed. Check the server logs."
                            : "Uploaded image was removed from Storage."
                });
            }

            /* ------------------------------------------------------ */
            /* Activity log                                           */
            /* ------------------------------------------------------ */

            uploadStage = "activity logging";

            await logActivity(
                req.user!.display_name || "user",
                req.user!.role,
                `Uploaded core value photo (${coreValue})`,
                "raw_photo"
            );

            console.log("[RAW PHOTO UPLOAD] Upload completed successfully", {
                photoId: photo.id,
                storageKey,
                coreValue
            });

            return res.status(201).json(photo);

        } catch (error: any) {
            console.error("[RAW PHOTO UPLOAD ERROR]", {
                stage: uploadStage,
                ...getErrorDetails(error)
            });

            /*
             * If an unexpected error occurs after Storage upload,
             * attempt to remove the uploaded file.
             */
            if (storageUploaded && storageKey) {
                try {
                    const { error: cleanupError } =
                        await supabaseAdmin.storage
                            .from(RAW_PHOTO_BUCKET)
                            .remove([storageKey]);

                    if (cleanupError) {
                        console.error(
                            "[RAW PHOTO CLEANUP ERROR]",
                            getErrorDetails(cleanupError)
                        );
                    } else {
                        console.log(
                            "[RAW PHOTO UPLOAD] Cleaned up Storage file",
                            { storageKey }
                        );
                    }
                } catch (cleanupException: any) {
                    console.error(
                        "[RAW PHOTO CLEANUP EXCEPTION]",
                        getErrorDetails(cleanupException)
                    );
                }
            }

            return res.status(500).json({
                error: "Raw photo upload failed.",
                stage: uploadStage,
                details: error?.message || "Unknown server error",
                code: error?.code || null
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
                error: "AI photo analysis is not configured."
            });
        }

        const { data: photo, error } = await supabaseAdmin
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
            const analysis = await analyzeRawPhoto(photo.public_url);

            const { data, error: updateError } =
                await supabaseAdmin
                    .from("photo_library")
                    .update({
                        ai_description: analysis.description,
                        ai_caption: analysis.caption,
                        ai_alt_text: analysis.alt_text,
                        ai_sensitive_flags: analysis.sensitive_flags,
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
        } catch (e: any) {
            console.error("[RAW PHOTO ANALYSIS ERROR]", getErrorDetails(e));

            return res.status(502).json({
                error: e?.message || "Photo analysis failed."
            });
        }
    }
);

/* ------------------------------------------------------------------ */
/* PATCH /raw-photos/:id                                               */
/* ------------------------------------------------------------------ */

const photoPatchSchema = z.object({
    consent_confirmed: z.boolean().optional(),
    core_value: z.string().trim().min(1).nullable().optional(),
    privacy_reviewed: z.boolean().optional(),
    approved_for_auto: z.boolean().optional(),
    ai_caption: z.string().trim().min(1).max(5000).optional(),
    ai_alt_text: z.string().trim().max(1000).optional()
}).strict();

rawPhotosRouter.patch(
    "/:id",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const parsed = photoPatchSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid photo update.",
                details: parsed.error.flatten()
            });
        }

        const patch: Record<string, unknown> = {
            updated_at: new Date().toISOString()
        };

        if (parsed.data.consent_confirmed !== undefined) {
            patch.consent_confirmed = parsed.data.consent_confirmed;
        }

        if (parsed.data.core_value !== undefined) {
            if (parsed.data.core_value !== null && !(await isActiveCoreValueKey(parsed.data.core_value))) {
                return res.status(400).json({ error: "The selected core value is not active or does not exist." });
            }
            if (req.user!.role !== "admin") {
                return res.status(403).json({
                    error:
                        "Only an administrator can move photos between core value directories."
                });
            }

            patch.core_value = parsed.data.core_value;
        }

        if (parsed.data.ai_caption !== undefined) {
            patch.ai_caption = parsed.data.ai_caption;
        }

        if (parsed.data.ai_alt_text !== undefined) {
            patch.ai_alt_text = parsed.data.ai_alt_text;
        }

        if (req.user!.role === "admin") {
            if (parsed.data.privacy_reviewed !== undefined) {
                patch.privacy_reviewed = parsed.data.privacy_reviewed;
            }

            if (parsed.data.approved_for_auto !== undefined) {
                patch.approved_for_auto = parsed.data.approved_for_auto;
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

        const { data, error } = await supabaseAdmin
            .from("photo_library")
            .update(patch)
            .eq("id", req.params.id)
            .select("*")
            .single();

        if (error) {
            console.error("[RAW PHOTO UPDATE ERROR]", getErrorDetails(error));

            return res.status(500).json({
                error: error.message
            });
        }

        return res.json(data);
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
        const bodySchema = z.object({
            content: z.string().trim().min(1).max(5000).optional(),
            platforms: z.array(
                z.enum(["facebook", "instagram"])
            ).min(1).max(2).optional()
        }).strict();

        const parsed = bodySchema.safeParse(req.body ?? {});

        if (!parsed.success) {
            return res.status(400).json({
                error: "Invalid post details.",
                details: parsed.error.flatten()
            });
        }

        const [
            { data: photo, error: photoError },
            { data: settings, error: settingsError }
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

        if (!photo.ai_caption && !parsed.data.content) {
            return res.status(400).json({
                error:
                    "Analyze the photo or provide a caption before creating a post."
            });
        }

        const content = parsed.data.content ?? photo.ai_caption;

        const platforms = parsed.data.platforms ?? [
            "facebook",
            "instagram"
        ];

        if (platforms.includes("instagram") && !photo.public_url) {
            return res.status(400).json({
                error: "Instagram requires a photo."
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

        let status: "scheduled" | "needs_review" = "needs_review";
        let scheduledFor: string | null = null;

        if (automaticMode && safeForAutomatic) {
            const allowedPlatforms = (
                settings.photo_auto_publish_platforms ??
                ["facebook", "instagram"]
            ) as string[];

            const selectedPlatforms = platforms.filter(
                (p) => allowedPlatforms.includes(p)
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
                Math.min(20, Number(settings.photo_max_per_day ?? 2))
            );

            const slots = await getUpcomingPostSlots(14);

            const { data: occupiedRows, error: occupiedError } =
                await supabaseAdmin
                    .from("posts")
                    .select("scheduled_for")
                    .eq("status", "scheduled")
                    .gte("scheduled_for", new Date().toISOString());

            if (occupiedError) {
                return res.status(500).json({
                    error: occupiedError.message
                });
            }

            const occupied = new Set(
                (occupiedRows ?? []).map(
                    (r: any) => new Date(r.scheduled_for).getTime()
                )
            );

            // PlannedSlot.scheduledAt is an ISO date string, not a Date.
            // Convert it before comparing timestamps or calculating day limits.
            const freeSlot = slots.find((slot) => {
                const slotDate = new Date(slot.scheduledAt);
                const slotTime = slotDate.getTime();

                return (
                    !Number.isNaN(slotTime) &&
                    !occupied.has(slotTime)
                );
            });

            if (!freeSlot) {
                return res.status(409).json({
                    error:
                        "No free publishing slot is available in the next 14 days."
                });
            }

            const freeSlotDate = new Date(freeSlot.scheduledAt);

            if (Number.isNaN(freeSlotDate.getTime())) {
                return res.status(500).json({
                    error: "The calendar returned an invalid publishing date."
                });
            }

            scheduledFor = freeSlotDate.toISOString();

            // Ghana uses UTC+0, so UTC boundaries match the calendar day.
            const dayStart = new Date(freeSlotDate);
            dayStart.setUTCHours(0, 0, 0, 0);

            const dayEnd = new Date(dayStart);
            dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

            const { count, error: countError } =
                await supabaseAdmin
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
                    .gte("scheduled_for", dayStart.toISOString())
                    .lt("scheduled_for", dayEnd.toISOString());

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

        const { data: post, error: postError } =
            await supabaseAdmin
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
                        original_storage_key: photo.storage_key,
                        auto_queued: status === "scheduled"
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

        await supabaseAdmin
            .from("photo_library")
            .update({
                status:
                    status === "scheduled"
                        ? "scheduled"
                        : "needs_review",
                updated_at: new Date().toISOString()
            })
            .eq("id", photo.id);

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
            automatic_queued: status === "scheduled",
            message:
                status === "scheduled"
                    ? "Photo post scheduled for automatic publishing."
                    : "Photo post submitted for administrator approval."
        });
    }
);
