// server/src/routes/media.ts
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
import { selectBestPhotoForContent, type PhotoCandidate } from "../lib/ai.js";
import { BRAND } from "../lib/brand.js";

export const mediaRouter = Router();

const BUCKET = process.env.MEDIA_BUCKET || "media";
const RAW_PHOTO_BUCKET = process.env.RAW_PHOTO_BUCKET || "raw-photos";
const MAX_BYTES = 10 * 1024 * 1024;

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

/**
 * Core value directories are managed in public.core_values.
 * Always read active keys from Supabase so the API and database stay in sync.
 */

async function getActiveCoreValues(): Promise<Array<{ key: string; title: string }>> {
    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key,title")
        .eq("is_active", true)
        .order("display_order", { ascending: true });

    if (error) {
        console.error("[MEDIA CORE VALUES QUERY]", error.message);
        throw new Error(`Could not load active core values: ${error.message}`);
    }

    return (data ?? [])
        .filter((item) => typeof item.key === "string" && item.key.trim().length > 0)
        .map((item) => ({ key: item.key.trim(), title: item.title || item.key.trim() }));
}

async function validateActiveCoreValue(value: unknown): Promise<{
    valid: boolean;
    key: string | null;
    available: Array<{ key: string; title: string }>;
}> {
    const available = await getActiveCoreValues();
    if (value === undefined || value === null || value === "") {
        return { valid: true, key: null, available };
    }

    if (typeof value !== "string") {
        return { valid: false, key: null, available };
    }

    const normalized = value.trim();
    const match = available.find((item) => item.key === normalized);
    return { valid: Boolean(match), key: match?.key ?? normalized, available };
}

/** Photo statuses eligible for flyer generation. */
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
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        )
    ) {
        return "image/png";
    }
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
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
        (buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
            buffer.subarray(0, 6).toString("ascii") === "GIF89a")
    ) {
        return "image/gif";
    }
    return null;
}

function isAllowedSize(s: unknown): s is AllowedSize {
    return typeof s === "string" && (ALLOWED_SIZES as readonly string[]).includes(s);
}

/* ------------------------------------------------------------------ */
/* HELPERS                                                             */
/* ------------------------------------------------------------------ */

function extractKeyFromPublicUrl(url: string): string | null {
    const m = url.match(/\/object\/public\/[^/]+\/(.+)$/);
    return m ? m[1] : null;
}

const PHOTO_SELECT_COLS =
    "id,storage_key,public_url,mime_type,core_value,ai_caption,ai_alt_text,ai_description,ai_sensitive_flags,ai_requires_human_review" as const;

async function listEligibleRawPhotos(opts: {
    coreValue?: string;
    limit?: number;
}): Promise<EligibleRawPhoto[]> {
    let query = supabaseAdmin
        .from("photo_library")
        .select(PHOTO_SELECT_COLS)
        .eq("consent_confirmed", true)
        .eq("privacy_reviewed", true)
        .in("status", FLYER_PHOTO_STATUSES as unknown as string[])
        .order("created_at", { ascending: false })
        .limit(opts.limit ?? 100);

    if (opts.coreValue) {
        query = query.eq("core_value", opts.coreValue);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as EligibleRawPhoto[];
}

async function loadRawPhotoById(photoId: string): Promise<EligibleRawPhoto | null> {
    const { data, error } = await supabaseAdmin
        .from("photo_library")
        .select(PHOTO_SELECT_COLS)
        .eq("id", photoId)
        .eq("consent_confirmed", true)
        .eq("privacy_reviewed", true)
        .in("status", FLYER_PHOTO_STATUSES as unknown as string[])
        .maybeSingle();

    if (error) throw new Error(error.message);
    return (data as unknown as EligibleRawPhoto | null) ?? null;
}

async function downloadRawPhoto(photo: EligibleRawPhoto): Promise<{
    buffer: Buffer;
    mimeType: AllowedMimeType;
}> {
    const { data, error } = await supabaseAdmin.storage
        .from(RAW_PHOTO_BUCKET)
        .download(photo.storage_key);

    if (error || !data) {
        throw new Error(
            `Could not download raw photo "${photo.storage_key}": ${error?.message || "not found"}`,
        );
    }

    const buffer = Buffer.from(await data.arrayBuffer());
    if (buffer.length === 0) throw new Error("Raw photo is empty.");
    if (buffer.length > MAX_BYTES) throw new Error("Raw photo exceeds the 10 MB limit.");

    if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(photo.mime_type)) {
        throw new Error(`Unsupported raw photo mime type: ${photo.mime_type}`);
    }

    return { buffer, mimeType: photo.mime_type as AllowedMimeType };
}

/* ------------------------------------------------------------------ */
/* STATUS + DIAGNOSE                                                   */
/* ------------------------------------------------------------------ */

mediaRouter.get("/status", requireAuth, (_req, res) => {
    res.json({ enabled: imageGenEnabled() });
});

mediaRouter.get("/diagnose", requireAuth, async (_req, res) => {
    const result: any = {
        bucket: { name: BUCKET, exists: false, public: false },
        rawPhotoBucket: { name: RAW_PHOTO_BUCKET, exists: false, public: false },
        ai: {
            enabled: imageGenEnabled(),
            model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst",
        },
        presets: Object.keys(PLATFORM_PRESETS),
    };
    try {
        const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
        if (error) throw error;
        const media = buckets?.find((b) => b.name === BUCKET);
        if (media) {
            result.bucket.exists = true;
            result.bucket.public = media.public;
        }
        const raw = buckets?.find((b) => b.name === RAW_PHOTO_BUCKET);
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
/* UPLOAD (manual image upload)                                        */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/upload",
    requireAuth,
    requireRole("admin", "editor"),
    express.raw({ type: ALLOWED_MIME_TYPES as unknown as string[], limit: MAX_BYTES }),
    async (req, res) => {
        const buffer = req.body as Buffer;
        if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
            return res.status(400).json({ error: "No image data received." });
        }
        if (buffer.length > MAX_BYTES) {
            return res.status(413).json({ error: `File exceeds ${MAX_BYTES} byte limit.` });
        }

        const detected = detectImageType(buffer);
        if (!detected) {
            return res.status(415).json({
                error: `Unsupported image type. Allowed: ${ALLOWED_MIME_TYPES.join(", ")}`,
            });
        }

        const declared = (req.headers["content-type"] || "").toString().split(";")[0].trim();
        if (declared && declared !== detected) {
            return res.status(415).json({
                error: `Content-Type '${declared}' does not match detected type '${detected}'.`,
            });
        }

        const requestedCoreValue = (req.header("x-core-value") || "").trim();
        let coreValue: string | null = null;
        try {
            const validation = await validateActiveCoreValue(requestedCoreValue);
            if (!validation.valid) {
                return res.status(400).json({
                    error: "Invalid or inactive core value directory.",
                    received: requestedCoreValue,
                    available_core_values: validation.available.map((item) => item.key),
                });
            }
            coreValue = validation.key;
        } catch (err: any) {
            return res.status(500).json({
                error: err?.message || "Could not validate core value directory.",
            });
        }
        if (coreValue && req.user!.role !== "admin") {
            return res.status(403).json({
                error: "Only administrators can upload photos into core value directories.",
            });
        }

        const ext = detected.split("/")[1] === "jpeg" ? "jpg" : detected.split("/")[1];
        const key = coreValue
            ? `core-values/${coreValue}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
            : `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        let originalFilename = req.header("x-file-name") || "";
        try {
            originalFilename = decodeURIComponent(originalFilename);
        } catch {
            /* keep safe raw header */
        }
        originalFilename = originalFilename.replace(/[\/\\\0\r\n]/g, "").slice(0, 255);

        const { error } = await supabaseAdmin.storage.from(BUCKET).upload(key, buffer, {
            contentType: detected,
            upsert: false,
            cacheControl: "31536000",
        });
        if (error) return res.status(500).json({ error: error.message });

        const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);

        const { data: photo, error: photoError } = await supabaseAdmin
            .from("photo_library")
            .insert({
                storage_key: key,
                public_url: data.publicUrl,
                original_filename: originalFilename || null,
                mime_type: detected,
                file_size: buffer.length,
                uploaded_by: req.user!.id,
                core_value: coreValue || null,
                status: "uploaded",
                consent_confirmed: false,
                privacy_reviewed: false,
                approved_for_auto: false,
            })
            .select("id,status")
            .single();

        if (photoError) {
            console.error("[RAW PHOTO LIBRARY INSERT]", photoError.message);
            await supabaseAdmin.storage.from(BUCKET).remove([key]);
            return res.status(500).json({
                error:
                    "The image was uploaded, but it could not be registered in the Raw Photo Library. Apply the Raw Photo Publisher database migration and try again.",
                storage_key: key,
            });
        }

        return res.json({ url: data.publicUrl, key, photo });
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
        const requestedCoreValue =
            typeof req.query.coreValue === "string" ? req.query.coreValue.trim() : "";

        try {
            const validation = await validateActiveCoreValue(requestedCoreValue);
            if (!validation.valid) {
                return res.status(400).json({
                    error: "Invalid or inactive core value directory.",
                    received: requestedCoreValue,
                    available_core_values: validation.available.map((item) => item.key),
                });
            }

            const photos = await listEligibleRawPhotos({ coreValue: validation.key ?? undefined });
            return res.json({
                photos,
                coreValues: validation.available.map((item) => item.key),
                coreValueOptions: validation.available,
            });
        } catch (err: any) {
            return res.status(500).json({ error: err?.message || "Failed to list eligible photos." });
        }
    },
);

/* ------------------------------------------------------------------ */
/* GENERATE (flyer / photo, with AI photo selection for flyers)        */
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
            /** Restrict AI photo selection to a single core value directory. */
            coreValue?: string;
            /** Skip AI selection and use this exact photo from the Raw Photo Library. */
            photoId?: string;
            /** Use a post's content as the caption + selection signal. */
            postId?: string;
        } = req.body ?? {};

        if (!imageGenEnabled()) {
            return res.status(503).json({ error: "AI image generation is not configured." });
        }
        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
            return res.status(400).json({ error: "An image prompt is required." });
        }
        if (preset && !PLATFORM_PRESETS[preset as PlatformPreset]) {
            return res.status(400).json({
                error: `Unknown preset. Allowed: ${Object.keys(PLATFORM_PRESETS).join(", ")}`,
            });
        }
        if (kind !== "photo" && kind !== "flyer") {
            return res.status(400).json({ error: "kind must be either 'photo' or 'flyer'." });
        }
        if (
            aspectRatio &&
            !(["square", "portrait", "landscape"] as string[]).includes(aspectRatio)
        ) {
            return res
                .status(400)
                .json({ error: "Invalid aspectRatio. Use square, portrait or landscape." });
        }
        if (quality && !(["low", "medium", "high"] as string[]).includes(quality)) {
            return res.status(400).json({ error: "Invalid quality. Use low, medium or high." });
        }
        if (typeof addLogo !== "boolean") {
            return res.status(400).json({ error: "addLogo must be a boolean." });
        }
        if (size && !isAllowedSize(size)) {
            return res.status(400).json({
                error: `Invalid size. Allowed: ${ALLOWED_SIZES.join(", ")}`,
            });
        }
        if (photoId !== undefined && photoId !== null && photoId !== "") {
            if (typeof photoId !== "string" || photoId.length > 100) {
                return res.status(400).json({ error: "Invalid photoId." });
            }
        }
        if (postId !== undefined && postId !== null && postId !== "") {
            if (typeof postId !== "string" || postId.length > 100) {
                return res.status(400).json({ error: "Invalid postId." });
            }
        }

        try {
            const coreValueValidation = await validateActiveCoreValue(coreValue);
            if (!coreValueValidation.valid) {
                return res.status(400).json({
                    error: "Invalid or inactive core value directory.",
                    received: coreValue,
                    available_core_values: coreValueValidation.available.map((item) => item.key),
                });
            }
            const activeCoreValue = coreValueValidation.key;

            /* ----------------------------------------------------------
             * If a postId is supplied, pull the post's content so that
             * AI photo selection and flyer copy are driven by the real
             * post rather than the generic prompt.
             * -------------------------------------------------------- */
            let resolvedCaption: string | undefined = caption;
            if (postId) {
                const { data: post, error: postError } = await supabaseAdmin
                    .from("posts")
                    .select("content")
                    .eq("id", postId)
                    .maybeSingle();

                if (postError) {
                    return res.status(500).json({ error: postError.message });
                }
                if (!post) {
                    return res.status(404).json({ error: "Post not found." });
                }
                if (!caption && typeof post.content === "string") {
                    resolvedCaption = post.content;
                }
            }

            /* ----------------------------------------------------------
             * Uploaded reference image (manual edit mode)
             * -------------------------------------------------------- */
            let referenceImage: { buffer: Buffer; mimeType: AllowedMimeType } | undefined;

            if (
                referenceImageKey !== undefined &&
                referenceImageKey !== null &&
                referenceImageKey !== ""
            ) {
                if (
                    typeof referenceImageKey !== "string" ||
                    !/^uploads\/[A-Za-z0-9._/-]+$/.test(referenceImageKey) ||
                    referenceImageKey.includes("..")
                ) {
                    return res
                        .status(400)
                        .json({ error: "Invalid reference image key. Upload an image first." });
                }

                const { data: sourceFile, error: sourceError } = await supabaseAdmin.storage
                    .from(BUCKET)
                    .download(referenceImageKey);

                if (sourceError || !sourceFile) {
                    return res.status(404).json({
                        error: "The uploaded reference image could not be found. Upload it again.",
                    });
                }

                const sourceBuffer = Buffer.from(await sourceFile.arrayBuffer());
                if (!sourceBuffer.length || sourceBuffer.length > MAX_BYTES) {
                    return res
                        .status(413)
                        .json({ error: "Reference image is empty or exceeds the 10 MB limit." });
                }

                const detectedType = detectImageType(sourceBuffer);
                if (!detectedType) {
                    return res
                        .status(415)
                        .json({ error: "The reference image format is not supported." });
                }

                referenceImage = { buffer: sourceBuffer, mimeType: detectedType };
            }

            /* ----------------------------------------------------------
             * FLYER PHOTO SELECTION (AI-DRIVEN)
             *
             * Flyers MUST anchor to a real photograph from the Raw Photo
             * Library. Resolution order:
             *   1. explicit `photoId`
             *   2. AI selection based on post content / caption + metadata
             * -------------------------------------------------------- */
            let sourcePhoto: ImageGenOptions["sourcePhoto"] | undefined;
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

                if (photoId) {
                    selected = await loadRawPhotoById(photoId);
                    if (!selected) {
                        return res.status(404).json({
                            error:
                                "The requested photo was not found or is not eligible. " +
                                "Confirm consent and complete privacy review first.",
                        });
                    }
                    selectionMeta = {
                        reason: "Photo explicitly selected by caller.",
                        confidence: "high",
                        alternativeIds: [],
                        candidateCount: 1,
                        mode: "explicit",
                    };
                } else {
                    const candidates = await listEligibleRawPhotos({
                        coreValue: activeCoreValue || undefined,
                    });

                    if (candidates.length === 0) {
                        return res.status(404).json({
                            error: activeCoreValue
                                ? `No eligible photos found in the '${activeCoreValue}' directory. Upload a photo, confirm consent, and complete privacy review first.`
                                : "No eligible photos are available in the Raw Photo Library. Upload a photo, confirm consent, and complete privacy review first.",
                        });
                    }

                    const photoCandidates: PhotoCandidate[] = candidates.map((p) => ({
                        id: p.id,
                        core_value: p.core_value,
                        ai_caption: p.ai_caption,
                        ai_alt_text: p.ai_alt_text,
                        ai_description: p.ai_description,
                        ai_sensitive_flags: p.ai_sensitive_flags,
                    }));

                    const selectionSignal =
                        (resolvedCaption && resolvedCaption.trim()) || prompt.trim();

                    const selection = await selectBestPhotoForContent(
                        selectionSignal,
                        photoCandidates,
                    );

                    selected = candidates.find((c) => c.id === selection.photoId) ?? null;
                    if (!selected) {
                        return res.status(500).json({
                            error: "AI selected a photo that could not be retrieved. Try again.",
                        });
                    }

                    selectionMeta = {
                        reason: selection.reason,
                        confidence: selection.confidence,
                        alternativeIds: selection.alternativeIds,
                        candidateCount: candidates.length,
                        mode: "ai-selected",
                    };
                }

                const downloaded = await downloadRawPhoto(selected);
                sourcePhoto = {
                    buffer: downloaded.buffer,
                    mimeType: downloaded.mimeType,
                    altText: selected.ai_alt_text || undefined,
                    caption: selected.ai_caption || undefined,
                };
                resolvedSourcePhotoId = selected.id;
            }

            const effectiveCaption =
                resolvedCaption ||
                sourcePhoto?.caption ||
                sourcePhoto?.altText ||
                undefined;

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
                variantSeed: variantSeed === undefined ? undefined : String(variantSeed),
                quality: quality ?? (kind === "flyer" ? "high" : "medium"),
                addLogo,
                referenceImage,
                sourcePhoto,
            });

            return res.json({
                url,
                usedReferenceImage: Boolean(referenceImage),
                usedSourcePhoto: Boolean(sourcePhoto),
                sourcePhotoId: resolvedSourcePhotoId,
                photoSelection: selectionMeta,
                preset: preset ?? null,
                dimensions: preset
                    ? PLATFORM_PRESETS[preset as PlatformPreset].size
                    : (size ?? null),
                editable: kind === "flyer",
            });
        } catch (err: any) {
            console.error("[MEDIA GENERATE ERROR]", err);
            return res.status(500).json({ error: err?.message || "Image generation failed." });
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
                error: `Invalid element. Allowed: ${allowed.join(", ")}`,
            });
        }
        if (!content || typeof content !== "object") {
            return res.status(400).json({ error: "Structured content is required." });
        }
        if (!imageGenEnabled()) {
            return res.status(503).json({ error: "AI is not configured." });
        }

        try {
            const value = await regenerateFlyerElement(
                element,
                content as StructuredContent,
                seed ?? `${Date.now()}|${Math.random().toString(36).slice(2)}`,
            );
            return res.json({ element, value });
        } catch (err: any) {
            return res.status(502).json({
                error: err?.message || "Element regeneration failed.",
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
        if (typeof text !== "string" || !text.trim()) {
            return res.status(400).json({ error: "Text to verify is required." });
        }
        return res.json(verifyBrandCopy({ text }));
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
        const expected = BRAND.website.replace(/^https?:\/\//i, "").toLowerCase();
        try {
            const r = await fetch(`https://${expected}`, {
                method: "HEAD",
                redirect: "follow",
            });
            return res.json({
                ok: r.ok,
                expected,
                checkedUrl: `https://${expected}`,
                status: r.status,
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
        const { key, url, name } = req.query as { key?: string; url?: string; name?: string };

        let storageKey: string | null = null;
        if (key && typeof key === "string") {
            if (!/^(ai-gen|uploads)\//.test(key) || key.includes("..")) {
                return res.status(400).json({ error: "Invalid key." });
            }
            storageKey = key;
        } else if (url && typeof url === "string") {
            storageKey = extractKeyFromPublicUrl(url);
            if (!storageKey) {
                return res
                    .status(400)
                    .json({ error: "Could not derive a storage key from that URL." });
            }
        } else {
            return res.status(400).json({ error: "Provide either ?key= or ?url=." });
        }

        try {
            const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(storageKey);
            if (error || !data) return res.status(404).json({ error: "File not found." });

            const buf = Buffer.from(await data.arrayBuffer());
            const safeName = (name || "hh-healing-hearts-flyer").replace(/[^\w.-]/g, "_");

            res.setHeader("Content-Type", "image/png");
            res.setHeader("Content-Disposition", `attachment; filename="${safeName}.png"`);
            return res.send(buf);
        } catch (err: any) {
            return res.status(500).json({ error: err?.message || "Download failed." });
        }
    },
);