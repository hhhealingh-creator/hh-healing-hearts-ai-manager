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
} from "../lib/ai-image.js";
import { BRAND } from "../lib/brand.js";

export const mediaRouter = Router();

const BUCKET = process.env.MEDIA_BUCKET || "media";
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
    // Supabase public URLs look like:
    // https://xxx.supabase.co/storage/v1/object/public/BUCKET/key
    const m = url.match(/\/object\/public\/[^/]+\/(.+)$/);
    return m ? m[1] : null;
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
        ai: {
            enabled: imageGenEnabled(),
            model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst",
        },
        presets: Object.keys(PLATFORM_PRESETS),
    };
    try {
        const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
        if (error) throw error;
        const bucket = buckets?.find((b) => b.name === BUCKET);
        if (bucket) {
            result.bucket.exists = true;
            result.bucket.public = bucket.public;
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

        const coreValue = (req.header("x-core-value") || "").trim();
        const allowedCoreValues = [
            "maternal_health_services",
            "child_nutrition_education",
            "community_outreach",
            "women_empowerment",
        ];
        if (coreValue && !allowedCoreValues.includes(coreValue)) {
            return res.status(400).json({ error: "Invalid core value directory." });
        }
        if (coreValue && req.user!.role !== "admin") {
            return res.status(403).json({ error: "Only administrators can upload photos into core value directories." });
        }

        const ext = detected.split("/")[1] === "jpeg" ? "jpg" : detected.split("/")[1];
        const key = coreValue
            ? `core-values/${coreValue}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
            : `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        let originalFilename = req.header("x-file-name") || "";
        try { originalFilename = decodeURIComponent(originalFilename); } catch { /* keep safe raw header */ }
        originalFilename = originalFilename.replace(/[\/\\\0\r\n]/g, "").slice(0, 255);

        const { error } = await supabaseAdmin.storage.from(BUCKET).upload(key, buffer, {
            contentType: detected,
            upsert: false,
            cacheControl: "31536000",
        });
        if (error) return res.status(500).json({ error: error.message });

        const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);

        // Register the untouched upload in the Raw Photo Library.
        // The original storage object is never modified by photo analysis.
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
                error: "The image was uploaded, but it could not be registered in the Raw Photo Library. Apply the Raw Photo Publisher database migration and try again.",
                storage_key: key,
            });
        }

        return res.json({ url: data.publicUrl, key, photo });
    },
);

/* ------------------------------------------------------------------ */
/* GENERATE (flyer / photo, with platform preset support)              */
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
        if (aspectRatio && !(["square", "portrait", "landscape"] as string[]).includes(aspectRatio)) {
            return res.status(400).json({ error: "Invalid aspectRatio. Use square, portrait or landscape." });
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

        try {
            let referenceImage: { buffer: Buffer; mimeType: AllowedMimeType } | undefined;

            if (referenceImageKey !== undefined && referenceImageKey !== null && referenceImageKey !== "") {
                if (typeof referenceImageKey !== "string" ||
                    !/^uploads\/[A-Za-z0-9._/-]+$/.test(referenceImageKey) ||
                    referenceImageKey.includes("..")) {
                    return res.status(400).json({ error: "Invalid reference image key. Upload an image first." });
                }

                const { data: sourceFile, error: sourceError } = await supabaseAdmin.storage
                    .from(BUCKET)
                    .download(referenceImageKey);

                if (sourceError || !sourceFile) {
                    return res.status(404).json({ error: "The uploaded reference image could not be found. Upload it again." });
                }

                const sourceBuffer = Buffer.from(await sourceFile.arrayBuffer());
                if (!sourceBuffer.length || sourceBuffer.length > MAX_BYTES) {
                    return res.status(413).json({ error: "Reference image is empty or exceeds the 10 MB limit." });
                }

                const detectedType = detectImageType(sourceBuffer);
                if (!detectedType) {
                    return res.status(415).json({ error: "The reference image format is not supported." });
                }

                referenceImage = { buffer: sourceBuffer, mimeType: detectedType };
            }

            const url = await generateImageAndStore({
                prompt: prompt.trim(),
                caption,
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
                addLogo, // the approved logo is composited locally, never generated by the model
                referenceImage,
            });

            return res.json({
                url,
                usedReferenceImage: Boolean(referenceImage),
                preset: preset ?? null,
                dimensions: preset ? PLATFORM_PRESETS[preset as PlatformPreset].size : (size ?? null),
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
            "headline", "kicker", "body", "cta", "date", "venue", "website", "tagline",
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
            return res.status(502).json({ error: err?.message || "Element regeneration failed." });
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
            // Only allow our own namespaces — prevents path traversal.
            if (!/^(ai-gen|uploads)\//.test(key) || key.includes("..")) {
                return res.status(400).json({ error: "Invalid key." });
            }
            storageKey = key;
        } else if (url && typeof url === "string") {
            storageKey = extractKeyFromPublicUrl(url);
            if (!storageKey) {
                return res.status(400).json({ error: "Could not derive a storage key from that URL." });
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
            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${safeName}.png"`,
            );
            return res.send(buf);
        } catch (err: any) {
            return res.status(500).json({ error: err?.message || "Download failed." });
        }
    },
);
