
import express, { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

import {
    generateImageAndStore,
    imageGenEnabled,
    PLATFORM_PRESETS,
    regenerateFlyerElement,
    verifyBrandCopy,
    type FlyerElement,
    type PlatformPreset,
    type StructuredContent,
    type FlyerPurpose,
    type ImageMood,
    type AspectRatio,
    type ImageGenOptions,
} from "../lib/ai-image.js";

import {
    selectBestPhotoForContent,
    type PhotoCandidate,
} from "../lib/ai.js";

import { BRAND } from "../lib/brand.js";

export const mediaRouter = Router();

const BUCKET = process.env.MEDIA_BUCKET || "media";
const RAW_PHOTO_BUCKET = process.env.RAW_PHOTO_BUCKET || "raw-photos";

const MAX_BYTES = 10 * 1024 * 1024;

const RECENT_PHOTO_HISTORY_LIMIT = 30;

const ALLOWED_MIME_TYPES = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
] as const;

const ALLOWED_SIZES = [
    "1024x1024",
    "1024x1536",
    "1536x1024",
] as const;

type AllowedMimeType = typeof ALLOWED_MIME_TYPES[number];
type AllowedSize = typeof ALLOWED_SIZES[number];

const CORE_VALUES = [
    "maternal_health_services",
    "child_nutrition_education",
    "community_outreach",
    "women_empowerment",
] as const;

type CoreValue = typeof CORE_VALUES[number];

const FLYER_PHOTO_STATUSES = [
    "uploaded",
    "analyzed",
    "needs_review",
    "scheduled",
    "published",
] as const;

interface EligibleRawPhoto {
    id: string;
    storage_key: string;
    public_url: string;
    mime_type: string;
    core_value: string | null;
    ai_caption: string | null;
    ai_alt_text: string | null;
    ai_description: string | null;
    ai_sensitive_flags: string[] | null;
    ai_requires_human_review: boolean | null;
}

/* ------------------------------------------------------------------ */
/* IMAGE VALIDATION                                                    */
/* ------------------------------------------------------------------ */

function detectImageType(buffer: Buffer): AllowedMimeType | null {
    if (
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(
            Buffer.from([
                0x89, 0x50, 0x4e, 0x47,
                0x0d, 0x0a, 0x1a, 0x0a,
            ]),
        )
    ) {
        return "image/png";
    }

    if (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }

    if (
        buffer.length >= 6 &&
        (
            buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
            buffer.subarray(0, 6).toString("ascii") === "GIF89a"
        )
    ) {
        return "image/gif";
    }

    return null;
}

function isAllowedSize(s: unknown): s is AllowedSize {
    return (
        typeof s === "string" &&
        (ALLOWED_SIZES as readonly string[]).includes(s)
    );
}

/* ------------------------------------------------------------------ */
/* HELPERS                                                             */
/* ------------------------------------------------------------------ */

function extractKeyFromPublicUrl(url: string): string | null {
    const match = url.match(/\/object\/public\/[^/]+\/(.+)$/);

    return match ? match[1] : null;
}

const PHOTO_SELECT_COLS =
    "id,storage_key,public_url,mime_type,core_value,ai_caption,ai_alt_text,ai_description,ai_sensitive_flags,ai_requires_human_review" as const;

/* ------------------------------------------------------------------ */
/* LOAD ALL ELIGIBLE RAW PHOTOS                                        */
/* ------------------------------------------------------------------ */

/**
 * Retrieves all eligible photos from the Raw Photo Library.
 *
 * Eligibility requirements:
 * 1. Consent confirmed.
 * 2. Privacy review completed.
 * 3. Photo status is eligible.
 *
 * approved_for_auto is deliberately not required.
 * Manual flyer generation is different from automatic publishing.
 *
 * Pagination prevents the selection from being limited
 * to the newest 100 photos.
 */
async function listEligibleRawPhotos(opts: {
    coreValue?: string;
}): Promise<EligibleRawPhoto[]> {
    const pageSize = 500;

    let offset = 0;

    const allPhotos: EligibleRawPhoto[] = [];

    while (true) {
        let query = supabaseAdmin
            .from("photo_library")
            .select(PHOTO_SELECT_COLS)
            .eq("consent_confirmed", true)
            .eq("privacy_reviewed", true)
            .in(
                "status",
                FLYER_PHOTO_STATUSES as unknown as string[],
            )
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(offset, offset + pageSize - 1);

        if (opts.coreValue) {
            query = query.eq("core_value", opts.coreValue);
        }

        const { data, error } = await query;

        if (error) {
            throw new Error(
                `Could not load eligible Raw Photo Library photos: ${error.message}`,
            );
        }

        const page = (data ?? []) as unknown as EligibleRawPhoto[];

        allPhotos.push(...page);

        if (page.length < pageSize) {
            break;
        }

        offset += pageSize;
    }

    return allPhotos;
}

/* ------------------------------------------------------------------ */
/* LOAD ONE ELIGIBLE PHOTO                                             */
/* ------------------------------------------------------------------ */

async function loadRawPhotoById(
    photoId: string,
): Promise<EligibleRawPhoto | null> {
    const { data, error } = await supabaseAdmin
        .from("photo_library")
        .select(PHOTO_SELECT_COLS)
        .eq("id", photoId)
        .eq("consent_confirmed", true)
        .eq("privacy_reviewed", true)
        .in(
            "status",
            FLYER_PHOTO_STATUSES as unknown as string[],
        )
        .maybeSingle();

    if (error) {
        throw new Error(error.message);
    }

    return (data as unknown as EligibleRawPhoto | null) ?? null;
}

/* ------------------------------------------------------------------ */
/* RECENT PHOTO USAGE HISTORY                                          */
/* ------------------------------------------------------------------ */

/**
 * Returns the IDs of the 30 most recently used photos.
 *
 * The history is global across all Core Values categories.
 *
 * The AI uses this information to favour other suitable photos
 * and reduce repeated appearances in generated flyers.
 */
async function getRecentlyUsedPhotoIds(): Promise<string[]> {
    const { data, error } = await supabaseAdmin
        .from("flyer_photo_usage")
        .select("photo_id")
        .order("used_at", { ascending: false })
        .limit(RECENT_PHOTO_HISTORY_LIMIT);

    if (error) {
        console.error(
            "[FLYER PHOTO HISTORY] Could not retrieve usage history:",
            error.message,
        );

        // Do not prevent flyer generation if history is unavailable.
        return [];
    }

    return [
        ...new Set(
            (data ?? [])
                .map((row: { photo_id: string }) => row.photo_id)
                .filter(Boolean),
        ),
    ];
}

/* ------------------------------------------------------------------ */
/* RECORD PHOTO USAGE                                                  */
/* ------------------------------------------------------------------ */

/**
 * Records a photo after successful flyer generation.
 *
 * Explicitly selected photos are recorded too, so the history
 * reflects all generated flyers using Raw Photo Library photos.
 */
async function recordFlyerPhotoUsage(opts: {
    photoId: string;
    postId?: string;
    userId?: string;
}): Promise<void> {
    const { error } = await supabaseAdmin
        .from("flyer_photo_usage")
        .insert({
            photo_id: opts.photoId,
            post_id: opts.postId || null,
            used_by: opts.userId || null,
            used_at: new Date().toISOString(),
        });

    if (error) {
        console.error(
            "[FLYER PHOTO HISTORY] Could not record photo usage:",
            error.message,
        );
    } else {
        console.log(
            "[FLYER PHOTO HISTORY] Photo usage recorded:",
            opts.photoId,
        );
    }
}

/* ------------------------------------------------------------------ */
/* DOWNLOAD RAW PHOTO                                                  */
/* ------------------------------------------------------------------ */

async function downloadRawPhoto(
    photo: EligibleRawPhoto,
): Promise<{
    buffer: Buffer;
    mimeType: AllowedMimeType;
}> {
    const { data, error } = await supabaseAdmin.storage
        .from(RAW_PHOTO_BUCKET)
        .download(photo.storage_key);

    if (error || !data) {
        throw new Error(
            `Could not download raw photo "${photo.storage_key}": ${error?.message || "not found"
            }`,
        );
    }

    const buffer = Buffer.from(await data.arrayBuffer());

    if (buffer.length === 0) {
        throw new Error("Raw photo is empty.");
    }

    if (buffer.length > MAX_BYTES) {
        throw new Error("Raw photo exceeds the 10 MB limit.");
    }

    if (
        !(ALLOWED_MIME_TYPES as readonly string[]).includes(
            photo.mime_type,
        )
    ) {
        throw new Error(
            `Unsupported raw photo mime type: ${photo.mime_type}`,
        );
    }

    return {
        buffer,
        mimeType: photo.mime_type as AllowedMimeType,
    };
}

/* ------------------------------------------------------------------ */
/* STATUS + DIAGNOSE                                                   */
/* ------------------------------------------------------------------ */

mediaRouter.get("/status", requireAuth, (_req, res) => {
    res.json({
        enabled: imageGenEnabled(),
    });
});

mediaRouter.get("/diagnose", requireAuth, async (_req, res) => {
    const result: any = {
        bucket: {
            name: BUCKET,
            exists: false,
            public: false,
        },

        rawPhotoBucket: {
            name: RAW_PHOTO_BUCKET,
            exists: false,
            public: false,
        },

        ai: {
            enabled: imageGenEnabled(),
            model:
                process.env.OPENAI_IMAGE_MODEL ||
                "gpt-image-2.6-sunburst",
        },

        presets: Object.keys(PLATFORM_PRESETS),
    };

    try {
        const { data: buckets, error } =
            await supabaseAdmin.storage.listBuckets();

        if (error) {
            throw error;
        }

        const media = buckets?.find(
            (bucket) => bucket.name === BUCKET,
        );

        if (media) {
            result.bucket.exists = true;
            result.bucket.public = media.public;
        }

        const raw = buckets?.find(
            (bucket) => bucket.name === RAW_PHOTO_BUCKET,
        );

        if (raw) {
            result.rawPhotoBucket.exists = true;
            result.rawPhotoBucket.public = raw.public;
        }
    } catch (err: any) {
        result.bucket.error = err.message;
    }

    return res.json(result);
});

/* ------------------------------------------------------------------ */
/* UPLOAD                                                              */
/* ------------------------------------------------------------------ */

/**
 * Uploads an image to:
 *
 * 1. MEDIA_BUCKET for normal media/reference-image operations.
 * 2. RAW_PHOTO_BUCKET for Raw Photo Library operations.
 *
 * The photo_library record always points to RAW_PHOTO_BUCKET.
 *
 * Consent and privacy review are initially false.
 *
 * Uploading a photo does not automatically grant permission
 * to use it in a flyer or publish it.
 */

mediaRouter.post(
    "/upload",
    requireAuth,
    requireRole("admin", "editor"),
    express.raw({
        type: ALLOWED_MIME_TYPES as unknown as string[],
        limit: MAX_BYTES,
    }),
    async (req, res) => {
        const buffer = req.body as Buffer;

        if (
            !buffer ||
            !Buffer.isBuffer(buffer) ||
            buffer.length === 0
        ) {
            return res.status(400).json({
                error: "No image data received.",
            });
        }

        if (buffer.length > MAX_BYTES) {
            return res.status(413).json({
                error: `File exceeds ${MAX_BYTES} byte limit.`,
            });
        }

        const detected = detectImageType(buffer);

        if (!detected) {
            return res.status(415).json({
                error: `Unsupported image type. Allowed: ${ALLOWED_MIME_TYPES.join(", ")}`,
            });
        }

        const declared = (
            req.headers["content-type"] || ""
        )
            .toString()
            .split(";")[0]
            .trim();

        if (declared && declared !== detected) {
            return res.status(415).json({
                error: `Content-Type '${declared}' does not match detected type '${detected}'.`,
            });
        }

        const coreValue = (
            req.header("x-core-value") || ""
        ).trim();

        if (
            coreValue &&
            !(CORE_VALUES as readonly string[]).includes(coreValue)
        ) {
            return res.status(400).json({
                error: "Invalid core value directory.",
            });
        }

        if (coreValue && req.user!.role !== "admin") {
            return res.status(403).json({
                error:
                    "Only administrators can upload photos into core value directories.",
            });
        }

        const ext =
            detected.split("/")[1] === "jpeg"
                ? "jpg"
                : detected.split("/")[1];

        const uniqueName =
            `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;

        const mediaKey = `uploads/${uniqueName}`;

        const rawPhotoKey = coreValue
            ? `core-values/${coreValue}/${uniqueName}`
            : `uploads/${uniqueName}`;

        let originalFilename =
            req.header("x-file-name") || "";

        try {
            originalFilename = decodeURIComponent(
                originalFilename,
            );
        } catch {
            // Keep original filename if decoding fails.
        }

        originalFilename = originalFilename
            .replace(/[\/\\\0\r\n]/g, "")
            .slice(0, 255);

        let mediaUploaded = false;
        let rawUploaded = false;

        try {
            /* ------------------------------------------------------
             * STEP 1: UPLOAD TO MEDIA BUCKET
             * ---------------------------------------------------- */

            const mediaUpload = await supabaseAdmin.storage
                .from(BUCKET)
                .upload(mediaKey, buffer, {
                    contentType: detected,
                    upsert: false,
                    cacheControl: "31536000",
                });

            if (mediaUpload.error) {
                return res.status(500).json({
                    error: mediaUpload.error.message,
                });
            }

            mediaUploaded = true;

            /* ------------------------------------------------------
             * STEP 2: UPLOAD TO RAW PHOTO BUCKET
             * ---------------------------------------------------- */

            const rawUpload = await supabaseAdmin.storage
                .from(RAW_PHOTO_BUCKET)
                .upload(rawPhotoKey, buffer, {
                    contentType: detected,
                    upsert: false,
                    cacheControl: "31536000",
                });

            if (rawUpload.error) {
                await supabaseAdmin.storage
                    .from(BUCKET)
                    .remove([mediaKey]);

                return res.status(500).json({
                    error:
                        `Could not save the Raw Photo Library copy: ${rawUpload.error.message}`,
                });
            }

            rawUploaded = true;

            /* ------------------------------------------------------
             * STEP 3: GET PUBLIC URLS
             * ---------------------------------------------------- */

            const { data: mediaUrl } =
                supabaseAdmin.storage
                    .from(BUCKET)
                    .getPublicUrl(mediaKey);

            const { data: rawPhotoUrl } =
                supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .getPublicUrl(rawPhotoKey);

            /* ------------------------------------------------------
             * STEP 4: REGISTER RAW PHOTO LIBRARY RECORD
             * ---------------------------------------------------- */

            const { data: photo, error: photoError } =
                await supabaseAdmin
                    .from("photo_library")
                    .insert({
                        storage_key: rawPhotoKey,
                        public_url: rawPhotoUrl.publicUrl,
                        original_filename:
                            originalFilename || null,
                        mime_type: detected,
                        file_size: buffer.length,
                        uploaded_by: req.user!.id,
                        core_value: coreValue || null,

                        status: "uploaded",

                        consent_confirmed: false,
                        privacy_reviewed: false,
                        approved_for_auto: false,
                        ai_requires_human_review: true,
                    })
                    .select("id,status")
                    .single();

            if (photoError) {
                console.error(
                    "[RAW PHOTO LIBRARY INSERT]",
                    photoError.message,
                );

                await supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .remove([rawPhotoKey]);

                await supabaseAdmin.storage
                    .from(BUCKET)
                    .remove([mediaKey]);

                return res.status(500).json({
                    error:
                        "The image was uploaded, but it could not be registered in the Raw Photo Library. Check that the Raw Photo Publisher database migration has been applied.",
                    details: photoError.message,
                });
            }

            return res.status(201).json({
                url: mediaUrl.publicUrl,
                key: mediaKey,
                rawPhotoKey,
                photo,
            });
        } catch (err: any) {
            console.error("[MEDIA UPLOAD ERROR]", err);

            if (rawUploaded) {
                await supabaseAdmin.storage
                    .from(RAW_PHOTO_BUCKET)
                    .remove([rawPhotoKey]);
            }

            if (mediaUploaded) {
                await supabaseAdmin.storage
                    .from(BUCKET)
                    .remove([mediaKey]);
            }

            return res.status(500).json({
                error:
                    err?.message || "Image upload failed.",
            });
        }
    },
);

/* ------------------------------------------------------------------ */
/* LIST ELIGIBLE FLYER PHOTOS                                          */
/* ------------------------------------------------------------------ */

mediaRouter.get(
    "/flyer-photos",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const coreValue =
            typeof req.query.coreValue === "string" &&
                req.query.coreValue
                ? req.query.coreValue
                : undefined;

        if (
            coreValue &&
            !(CORE_VALUES as readonly string[]).includes(coreValue)
        ) {
            return res.status(400).json({
                error: `Invalid coreValue. Allowed: ${CORE_VALUES.join(", ")}`,
            });
        }

        try {
            const photos = await listEligibleRawPhotos({
                coreValue,
            });

            return res.json({
                photos,
                coreValues: CORE_VALUES,
            });
        } catch (err: any) {
            console.error("[FLYER PHOTOS ERROR]", err);

            return res.status(500).json({
                error:
                    err?.message ||
                    "Failed to list eligible photos.",
            });
        }
    },
);

/* ------------------------------------------------------------------ */
/* GENERATE FLYER OR PHOTO                                             */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/generate",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const {
            prompt,
            kind = "photo",
            preset,
            size,
            caption,
            purpose,
            mood,
            style,
            quality,
            referenceImageKey,
            aspectRatio,
            design,
            variantSeed,
            addLogo = true,
            coreValue,
            photoId,
            postId,
        }: {
            prompt?: string;
            kind?: "photo" | "flyer";
            preset?: PlatformPreset;
            size?: AllowedSize;
            caption?: string;
            purpose?: FlyerPurpose;
            mood?: ImageMood;
            style?: string;
            quality?: "low" | "medium" | "high";
            referenceImageKey?: string;
            aspectRatio?: AspectRatio;
            design?: string;
            variantSeed?: string | number;
            addLogo?: boolean;
            coreValue?: string;
            photoId?: string;
            postId?: string;
        } = req.body ?? {};

        if (!imageGenEnabled()) {
            return res.status(503).json({
                error: "AI image generation is not configured.",
            });
        }

        if (
            !prompt ||
            typeof prompt !== "string" ||
            !prompt.trim()
        ) {
            return res.status(400).json({
                error: "An image prompt is required.",
            });
        }

        if (
            preset &&
            !PLATFORM_PRESETS[preset as PlatformPreset]
        ) {
            return res.status(400).json({
                error:
                    `Unknown preset. Allowed: ${Object.keys(PLATFORM_PRESETS).join(", ")}`,
            });
        }

        if (kind !== "photo" && kind !== "flyer") {
            return res.status(400).json({
                error: "kind must be either 'photo' or 'flyer'.",
            });
        }

        if (
            aspectRatio &&
            !(
                ["square", "portrait", "landscape"] as string[]
            ).includes(aspectRatio)
        ) {
            return res.status(400).json({
                error:
                    "Invalid aspectRatio. Use square, portrait or landscape.",
            });
        }

        if (
            quality &&
            !(
                ["low", "medium", "high"] as string[]
            ).includes(quality)
        ) {
            return res.status(400).json({
                error: "Invalid quality. Use low, medium or high.",
            });
        }

        if (typeof addLogo !== "boolean") {
            return res.status(400).json({
                error: "addLogo must be a boolean.",
            });
        }

        if (size && !isAllowedSize(size)) {
            return res.status(400).json({
                error:
                    `Invalid size. Allowed: ${ALLOWED_SIZES.join(", ")}`,
            });
        }

        if (
            coreValue !== undefined &&
            coreValue !== null &&
            coreValue !== ""
        ) {
            if (
                typeof coreValue !== "string" ||
                !(CORE_VALUES as readonly string[]).includes(coreValue)
            ) {
                return res.status(400).json({
                    error:
                        `Invalid coreValue. Allowed: ${CORE_VALUES.join(", ")}`,
                });
            }
        }

        if (
            photoId !== undefined &&
            photoId !== null &&
            photoId !== ""
        ) {
            if (
                typeof photoId !== "string" ||
                photoId.length > 100
            ) {
                return res.status(400).json({
                    error: "Invalid photoId.",
                });
            }
        }

        if (
            postId !== undefined &&
            postId !== null &&
            postId !== ""
        ) {
            if (
                typeof postId !== "string" ||
                postId.length > 100
            ) {
                return res.status(400).json({
                    error: "Invalid postId.",
                });
            }
        }

        try {
            /* ------------------------------------------------------
             * LOAD POST CONTENT
             * ---------------------------------------------------- */

            let resolvedCaption: string | undefined = caption;

            if (postId) {
                const { data: post, error: postError } =
                    await supabaseAdmin
                        .from("posts")
                        .select("content")
                        .eq("id", postId)
                        .maybeSingle();

                if (postError) {
                    return res.status(500).json({
                        error: postError.message,
                    });
                }

                if (!post) {
                    return res.status(404).json({
                        error: "Post not found.",
                    });
                }

                if (
                    !caption &&
                    typeof post.content === "string"
                ) {
                    resolvedCaption = post.content;
                }
            }

            /* ------------------------------------------------------
             * UPLOADED REFERENCE IMAGE
             * ---------------------------------------------------- */

            let referenceImage:
                | {
                    buffer: Buffer;
                    mimeType: AllowedMimeType;
                }
                | undefined;

            if (
                referenceImageKey !== undefined &&
                referenceImageKey !== null &&
                referenceImageKey !== ""
            ) {
                if (
                    typeof referenceImageKey !== "string" ||
                    !/^uploads\/[A-Za-z0-9._/-]+$/.test(
                        referenceImageKey,
                    ) ||
                    referenceImageKey.includes("..")
                ) {
                    return res.status(400).json({
                        error:
                            "Invalid reference image key. Upload an image first.",
                    });
                }

                const { data: sourceFile, error: sourceError } =
                    await supabaseAdmin.storage
                        .from(BUCKET)
                        .download(referenceImageKey);

                if (sourceError || !sourceFile) {
                    return res.status(404).json({
                        error:
                            "The uploaded reference image could not be found. Upload it again.",
                    });
                }

                const sourceBuffer = Buffer.from(
                    await sourceFile.arrayBuffer(),
                );

                if (
                    !sourceBuffer.length ||
                    sourceBuffer.length > MAX_BYTES
                ) {
                    return res.status(413).json({
                        error:
                            "Reference image is empty or exceeds the 10 MB limit.",
                    });
                }

                const detectedType =
                    detectImageType(sourceBuffer);

                if (!detectedType) {
                    return res.status(415).json({
                        error:
                            "The reference image format is not supported.",
                    });
                }

                referenceImage = {
                    buffer: sourceBuffer,
                    mimeType: detectedType,
                };
            }

            /* ------------------------------------------------------
             * FLYER PHOTO SELECTION
             *
             * 1. Explicit photoId takes priority.
             * 2. Otherwise AI evaluates all eligible photos.
             * 3. Recent-use history helps avoid repetition.
             *
             * Consent and privacy review are mandatory.
             * Automatic-publishing approval is not required for
             * manually generated flyers.
             * ---------------------------------------------------- */

            let sourcePhoto:
                ImageGenOptions["sourcePhoto"] | undefined;

            let resolvedSourcePhotoId: string | null = null;

            let selectionMeta: {
                reason: string;
                confidence: "high" | "medium" | "low";
                alternativeIds: string[];
                candidateCount: number;
                mode: "explicit" | "ai-selected";
            } | null = null;

            if (kind === "flyer") {
                let selected: EligibleRawPhoto | null = null;

                /* --------------------------------------------------
                 * OPTION 1: EXPLICIT PHOTO SELECTION
                 * ------------------------------------------------ */

                if (photoId) {
                    selected = await loadRawPhotoById(photoId);

                    if (!selected) {
                        return res.status(404).json({
                            error:
                                "The requested photo was not found or is not eligible. Confirm consent and complete privacy review first.",
                        });
                    }

                    selectionMeta = {
                        reason:
                            "Photo explicitly selected by caller.",
                        confidence: "high",
                        alternativeIds: [],
                        candidateCount: 1,
                        mode: "explicit",
                    };
                }

                /* --------------------------------------------------
                 * OPTION 2: AI PHOTO SELECTION
                 * ------------------------------------------------ */

                else {
                    // Retrieve the entire eligible photo library.
                    const candidates =
                        await listEligibleRawPhotos({
                            coreValue: coreValue || undefined,
                        });

                    if (candidates.length === 0) {
                        return res.status(404).json({
                            error: coreValue
                                ? `No eligible photos found in the '${coreValue}' directory. Upload a photo, confirm consent, and complete privacy review first.`
                                : "No eligible photos are available in the Raw Photo Library. Upload a photo, confirm consent, and complete privacy review first.",
                        });
                    }

                    // Convert database records to AI candidates.
                    const photoCandidates: PhotoCandidate[] =
                        candidates.map((photo) => ({
                            id: photo.id,
                            core_value: photo.core_value,
                            ai_caption: photo.ai_caption,
                            ai_alt_text: photo.ai_alt_text,
                            ai_description: photo.ai_description,
                            ai_sensitive_flags:
                                photo.ai_sensitive_flags,
                        }));

                    // Retrieve persistent recent-use history.
                    const recentlyUsedPhotoIds =
                        await getRecentlyUsedPhotoIds();

                    // Use the actual flyer caption when available.
                    // Otherwise use the image prompt.
                    const selectionSignal =
                        (
                            resolvedCaption &&
                            resolvedCaption.trim()
                        ) || prompt.trim();

                    console.log(
                        "[FLYER PHOTO SELECTION]",
                        {
                            candidateCount: candidates.length,
                            recentlyUsedCount:
                                recentlyUsedPhotoIds.length,
                            coreValue: coreValue || "all",
                        },
                    );

                    // Let AI choose the most relevant photograph,
                    // considering recent photo usage.
                    const selection =
                        await selectBestPhotoForContent(
                            selectionSignal,
                            photoCandidates,
                            {
                                recentlyUsedPhotoIds,
                            },
                        );

                    selected =
                        candidates.find(
                            (candidate) =>
                                candidate.id === selection.photoId,
                        ) ?? null;

                    if (!selected) {
                        return res.status(500).json({
                            error:
                                "AI selected a photo that could not be retrieved. Try again.",
                        });
                    }

                    selectionMeta = {
                        reason: selection.reason,
                        confidence: selection.confidence,
                        alternativeIds:
                            selection.alternativeIds,
                        candidateCount: candidates.length,
                        mode: "ai-selected",
                    };

                    console.log(
                        "[FLYER PHOTO SELECTED]",
                        {
                            photoId: selected.id,
                            coreValue: selected.core_value,
                            confidence: selection.confidence,
                            reason: selection.reason,
                        },
                    );
                }

                /* --------------------------------------------------
                 * DOWNLOAD SELECTED RAW PHOTO
                 * ------------------------------------------------ */

                const downloaded =
                    await downloadRawPhoto(selected);

                sourcePhoto = {
                    buffer: downloaded.buffer,
                    mimeType: downloaded.mimeType,
                    altText:
                        selected.ai_alt_text || undefined,
                    caption:
                        selected.ai_caption || undefined,
                };

                resolvedSourcePhotoId = selected.id;
            }

            /* ------------------------------------------------------
             * FINAL CAPTION
             * ---------------------------------------------------- */

            const effectiveCaption =
                resolvedCaption ||
                sourcePhoto?.caption ||
                sourcePhoto?.altText ||
                undefined;

            /* ------------------------------------------------------
             * GENERATE IMAGE
             * ---------------------------------------------------- */

            const url = await generateImageAndStore({
                prompt: prompt.trim(),
                caption: effectiveCaption,
                kind,
                preset,
                size,
                style,
                design,
                purpose,
                mood,
                aspectRatio,
                variantSeed:
                    variantSeed === undefined
                        ? undefined
                        : String(variantSeed),
                quality:
                    quality ??
                    (kind === "flyer" ? "high" : "medium"),
                addLogo,
                referenceImage,
                sourcePhoto,
            });

            /* ------------------------------------------------------
             * RECORD SUCCESSFUL PHOTO USAGE
             *
             * Only record after image generation succeeds.
             * Explicitly selected photos are recorded too.
             * ---------------------------------------------------- */

            if (resolvedSourcePhotoId) {
                await recordFlyerPhotoUsage({
                    photoId: resolvedSourcePhotoId,
                    postId,
                    userId: req.user?.id,
                });
            }

            /* ------------------------------------------------------
             * RESPONSE
             * ---------------------------------------------------- */

            return res.json({
                url,

                usedReferenceImage: Boolean(referenceImage),

                usedSourcePhoto: Boolean(sourcePhoto),

                sourcePhotoId: resolvedSourcePhotoId,

                photoSelection: selectionMeta,

                preset: preset ?? null,

                dimensions: preset
                    ? PLATFORM_PRESETS[preset as PlatformPreset].size
                    : size ?? null,

                editable: kind === "flyer",
            });
        } catch (err: any) {
            console.error("[MEDIA GENERATE ERROR]", err);

            return res.status(500).json({
                error:
                    err?.message || "Image generation failed.",
            });
        }
    },
);

/* ------------------------------------------------------------------ */
/* REGENERATE A SINGLE COPY ELEMENT                                    */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/regenerate-element",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const { element, content, seed } = req.body ?? {};

        const allowed: FlyerElement[] = [
            "headline",
            "kicker",
            "body",
            "cta",
            "date",
            "venue",
            "website",
            "tagline",
        ];

        if (!allowed.includes(element)) {
            return res.status(400).json({
                error:
                    `Invalid element. Allowed: ${allowed.join(", ")}`,
            });
        }

        if (!content || typeof content !== "object") {
            return res.status(400).json({
                error: "Structured content is required.",
            });
        }

        if (!imageGenEnabled()) {
            return res.status(503).json({
                error: "AI is not configured.",
            });
        }

        try {
            const value = await regenerateFlyerElement(
                element,
                content as StructuredContent,
                seed ??
                `${Date.now()}|${Math.random().toString(36).slice(2)}`,
            );

            return res.json({
                element,
                value,
            });
        } catch (err: any) {
            return res.status(502).json({
                error:
                    err?.message ||
                    "Element regeneration failed.",
            });
        }
    },
);

/* ------------------------------------------------------------------ */
/* BRAND IDENTITY VERIFICATION                                         */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/verify-brand",
    requireAuth,
    requireRole("admin", "editor"),
    (req, res) => {
        const { text } = req.body ?? {};

        if (
            typeof text !== "string" ||
            !text.trim()
        ) {
            return res.status(400).json({
                error: "Text to verify is required.",
            });
        }

        return res.json(
            verifyBrandCopy({ text }),
        );
    },
);

/* ------------------------------------------------------------------ */
/* WEBSITE / LINK VERIFICATION                                         */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/verify-website",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req, res) => {
        const expected = BRAND.website
            .replace(/^https?:\/\//i, "")
            .toLowerCase();

        try {
            const response = await fetch(
                `https://${expected}`,
                {
                    method: "HEAD",
                    redirect: "follow",
                },
            );

            return res.json({
                ok: response.ok,
                expected,
                checkedUrl: `https://${expected}`,
                status: response.status,
            });
        } catch (err: any) {
            return res.json({
                ok: false,
                expected,
                error: err?.message || "Unreachable",
            });
        }
    },
);

/* ------------------------------------------------------------------ */
/* HIGH-RESOLUTION DOWNLOAD                                            */
/* ------------------------------------------------------------------ */

mediaRouter.get(
    "/download",
    requireAuth,
    requireRole("admin", "editor", "viewer"),
    async (req, res) => {
        const {
            key,
            url,
            name,
        } = req.query as {
            key?: string;
            url?: string;
            name?: string;
        };

        let storageKey: string | null = null;

        if (key && typeof key === "string") {
            if (
                !/^(ai-gen|uploads)\//.test(key) ||
                key.includes("..")
            ) {
                return res.status(400).json({
                    error: "Invalid key.",
                });
            }

            storageKey = key;
        } else if (
            url &&
            typeof url === "string"
        ) {
            storageKey = extractKeyFromPublicUrl(url);

            if (!storageKey) {
                return res.status(400).json({
                    error:
                        "Could not derive a storage key from that URL.",
                });
            }
        } else {
            return res.status(400).json({
                error: "Provide either ?key= or ?url=.",
            });
        }

        try {
            const { data, error } =
                await supabaseAdmin.storage
                    .from(BUCKET)
                    .download(storageKey);

            if (error || !data) {
                return res.status(404).json({
                    error: "File not found.",
                });
            }

            const buffer = Buffer.from(
                await data.arrayBuffer(),
            );

            const safeName = (
                name || "hh-healing-hearts-flyer"
            ).replace(/[^\w.-]/g, "_");

            res.setHeader(
                "Content-Type",
                "image/png",
            );

            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${safeName}.png"`,
            );

            return res.send(buffer);
        } catch (err: any) {
            return res.status(500).json({
                error:
                    err?.message || "Download failed.",
            });
        }
    },
);
