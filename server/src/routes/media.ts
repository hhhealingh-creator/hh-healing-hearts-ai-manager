// server/src/routes/media.ts
// No multer. Uploads use express.raw() for the multipart-free binary body.
import express, { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import {
    requireAuth,
    requireRole,
} from "../middleware/auth.js";
import {
    generateImageAndStore,
    imageGenEnabled,
} from "../lib/ai-image.js";

export const mediaRouter = Router();

const BUCKET = process.env.MEDIA_BUCKET || "media";
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/* ------------------------------------------------------------------ */
/*  GET /api/media/status                                              */
/* ------------------------------------------------------------------ */

mediaRouter.get("/status", requireAuth, (_req, res) => {
    res.json({ enabled: imageGenEnabled() });
});

/* ------------------------------------------------------------------ */
/*  POST /api/media/upload                                             */
/*                                                                     */
/*  The browser sends the raw image bytes as the body and sets         */
/*  `Content-Type: image/png` (or jpeg/webp/…).                        */
/*  express.raw() gives us a Buffer — no multipart, no multer.         */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/upload",
    requireAuth,
    requireRole("admin", "editor"),
    express.raw({
        type: "image/*",
        limit: MAX_BYTES,
    }),
    async (req, res) => {
        const buffer = req.body as Buffer;

        if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
            return res.status(400).json({
                error:
                    "No image data received. Send the raw image bytes with a valid Content-Type.",
            });
        }

        const mimeType =
            (req.headers["content-type"] || "image/png")
                .toString()
                .split(";")[0]
                .trim() || "image/png";

        const ext = (mimeType.split("/")[1] || "png").replace(
            "jpeg",
            "jpg"
        );

        const key = `uploads/${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 10)}.${ext}`;

        const { error } = await supabaseAdmin.storage
            .from(BUCKET)
            .upload(key, buffer, {
                contentType: mimeType,
                upsert: false,
                cacheControl: "31536000",
            });

        if (error) {
            console.error("[MEDIA UPLOAD ERROR]", error);
            return res
                .status(500)
                .json({ error: error.message });
        }

        const { data } =
            supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);

        return res.json({ url: data.publicUrl });
    }
);

/* ------------------------------------------------------------------ */
/*  POST /api/media/generate                                           */
/*  body: { prompt, kind?: "photo"|"flyer", size? }                    */
/* ------------------------------------------------------------------ */

mediaRouter.post(
    "/generate",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const {
            prompt,
            kind = "photo",
            size,
        }: {
            prompt?: string;
            kind?: "photo" | "flyer";
            size?: "1024x1024" | "1024x1536" | "1536x1024";
        } = req.body ?? {};

        if (!imageGenEnabled()) {
            return res.status(503).json({
                error:
                    "AI image generation is not configured. Set OPENAI_API_KEY on the server.",
            });
        }

        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
            return res
                .status(400)
                .json({ error: "An image prompt is required." });
        }

        let finalPrompt = prompt.trim();
        let style: string;

        if (kind === "flyer") {
            finalPrompt =
                `Design a promotional social media flyer for a nonprofit ` +
                `called Healing Hearts. Theme: ${prompt.trim()}. ` +
                `Layout: bold headline area at the top, clear focal visual, ` +
                `space for supporting text. Modern, professional, high quality.`;
            style =
                "clean marketing flyer, vibrant colors, professional typography";
        } else {
            style =
                "professional photograph, natural lighting, high detail, no text";
        }

        try {
            const url = await generateImageAndStore({
                prompt: finalPrompt,
                style,
                size: size || "1024x1024",
                quality: "medium",
            });
            return res.json({ url });
        } catch (err: any) {
            console.error("[MEDIA GENERATE ERROR]", err);
            return res.status(500).json({
                error:
                    err?.message || "Image generation failed.",
            });
        }
    }
);