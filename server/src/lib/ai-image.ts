// lib/ai-image.ts
import { supabaseAdmin } from "./supabase.js";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-1";
const BUCKET = process.env.MEDIA_BUCKET || "media";

export function imageGenEnabled(): boolean {
    return Boolean(OPENAI_API_KEY);
}

export interface ImageGenOptions {
    prompt: string;
    style?: string;
    size?: "1024x1024" | "1024x1536" | "1536x1024";
    quality?: "low" | "medium" | "high";
}

/**
 * Generate an image via OpenAI and immediately persist it in Supabase
 * Storage, returning a stable public URL.
 *
 * Persisting is required because:
 *   - dall-e-3 `url` responses expire in ~1 hour
 *   - Meta (Instagram in particular) needs a public HTTPS URL at publish time
 */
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
            // For gpt-image-1 this is the only format. For dall-e-3 the API
            // accepts b64_json and returns it, avoiding the expiry problem.
            response_format: IMAGE_MODEL === "dall-e-3" ? "b64_json" : undefined,
        }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
        throw new Error(data?.error?.message || `Image generation failed (${res.status})`);
    }

    const item = data?.data?.[0];
    if (!item) throw new Error("Image generation returned no data");

    // Grab bytes: prefer base64, fall back to downloading the temp URL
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