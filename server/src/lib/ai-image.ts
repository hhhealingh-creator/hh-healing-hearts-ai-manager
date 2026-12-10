// server/src/lib/ai-image.ts
import { supabaseAdmin } from "./supabase.js";
import sharp from "sharp";
import path from "node:path";
import fs from "node:fs/promises";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare";
const BUCKET = process.env.MEDIA_BUCKET || "media";

export function imageGenEnabled(): boolean {
    return Boolean(OPENAI_API_KEY);
}

export interface ImageGenOptions {
    prompt: string;
    style?: string;
    size?: "1024x1024" | "1024x1536" | "1536x1024";
    quality?: "low" | "medium" | "high";
    addLogo?: boolean; // <-- New flag
}

export async function generateImageAndStore(opts: ImageGenOptions): Promise<string> {
    if (!OPENAI_API_KEY) {
        throw new Error("Image generation not configured (OPENAI_API_KEY missing)");
    }

    const prompt = opts.style
        ? `${opts.prompt}\n\nStyle: ${opts.style}`
        : opts.prompt;

    const res = await fetch(`${OPENAI_BASE}/images/generations`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
            model: IMAGE_MODEL,
            prompt,
            n: 1,
            size: opts.size ?? "1024x1024",
            quality: opts.quality ?? "medium",
        }),
    });

    const data: any = await res.json().catch(() => ({}));

    if (!res.ok || data?.error) {
        throw new Error(
            data?.error?.message ||
            `Image generation failed (${res.status})`
        );
    }

    const item = data?.data?.[0];
    if (!item) throw new Error("Image generation returned no data");

    // 1. Get the raw bytes from OpenAI
    let bytes: Buffer;
    if (item.b64_json) {
        bytes = Buffer.from(item.b64_json, "base64");
    } else if (item.url) {
        const r = await fetch(item.url);
        if (!r.ok) throw new Error(`Failed to fetch generated image (${r.status})`);
        bytes = Buffer.from(await r.arrayBuffer());
    } else {
        throw new Error("Image generation returned neither b64_json nor url");
    }

    // 2. Composite the logo if requested
    if (opts.addLogo) {
        try {
            // Resolve path to server/src/assets/logo.png
            const logoPath = path.resolve(__dirname, "../assets/logo.png");
            await fs.access(logoPath); // Throws if file doesn't exist

            // Resize logo to 250x250 (keeps aspect ratio, transparent background)
            const logoSize = 250;
            const resizedLogo = await sharp(logoPath)
                .resize(logoSize, logoSize, {
                    fit: "contain",
                    background: { r: 0, g: 0, b: 0, alpha: 0 }
                })
                .toBuffer();

            const generatedImage = sharp(bytes);
            const metadata = await generatedImage.metadata();

            // Paste logo at top-center
            bytes = await generatedImage
                .composite([
                    {
                        input: resizedLogo,
                        top: 40, // 40px from the top edge
                        left: Math.floor(((metadata.width || 1024) - logoSize) / 2), // centered
                    }
                ])
                .png()
                .toBuffer();

        } catch (err) {
            console.warn("[AI-IMAGE] Could not composite logo. Did you save it to server/src/assets/logo.png?", err);
            // We don't throw here, we just return the image without the logo
        }
    }

    // 3. Upload final image to Supabase
    const key = `ai-gen/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.png`;

    const { error: upErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .upload(key, bytes, {
            contentType: "image/png",
            upsert: false,
            cacheControl: "31536000",
        });

    if (upErr) throw upErr;

    const { data: pub } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);

    return pub.publicUrl;
}