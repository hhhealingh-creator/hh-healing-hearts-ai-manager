import crypto from "crypto";
import { Router, raw } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { classifyComment } from "../lib/classify.js";
import {
    fetchFacebookCommentById,
    fetchInstagramCommentById,
} from "../lib/meta.js";

export const webhooksRouter = Router();

const VERIFY_TOKEN = process.env.META_WEBHOOK_VERIFY_TOKEN || "";
const APP_SECRET = process.env.META_APP_SECRET || "";

// Webhook verification (one-time subscribe from the Meta app dashboard)
webhooksRouter.get("/meta", (req, res) => {
    if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === VERIFY_TOKEN) {
        return res.status(200).send(req.query["hub.challenge"]);
    }
    res.sendStatus(403);
});

// Raw body so we can verify X-Hub-Signature-256
webhooksRouter.post("/meta", raw({ type: "application/json" }), async (req, res) => {
    // ALWAYS ack quickly so Meta doesn't disable the webhook on slow handling.
    res.status(200).end();

    try {
        const bodyBuf = req.body as Buffer;
        if (APP_SECRET) {
            const sig = req.get("x-hub-signature-256") || "";
            if (!verifySignature(bodyBuf, sig, APP_SECRET)) {
                console.warn("[webhook] bad signature");
                return;
            }
        }
        const payload = JSON.parse(bodyBuf.toString("utf8"));
        await handlePayload(payload);
    } catch (e) {
        console.error("[webhook] handler error:", e);
    }
});

async function handlePayload(payload: any) {
    const object = payload?.object;
    for (const entry of payload?.entry ?? []) {
        for (const change of entry?.changes ?? []) {
            try {
                if (object === "page" && change.field === "feed") {
                    const v = change.value ?? {};
                    if (v.item === "comment" && v.verb === "add" && v.comment_id) {
                        await ingestComment("facebook", v.comment_id, v.post_id ?? null);
                    }
                } else if (object === "instagram" && change.field === "comments") {
                    const v = change.value ?? {};
                    if (v.id) await ingestComment("instagram", v.id, v.media?.id ?? null);
                }
            } catch (e) {
                console.warn("[webhook] change failed:", (e as Error).message);
            }
        }
    }
}

async function ingestComment(platform: "facebook" | "instagram", commentId: string, postExternalId: string | null) {
    // Dedup by (platform, external_id)
    const { data: existing } = await supabaseAdmin
        .from("comments").select("id").eq("platform", platform).eq("external_id", commentId).maybeSingle();
    if (existing) return;

    const c = platform === "facebook"
        ? await fetchFacebookCommentById(commentId)
        : await fetchInstagramCommentById(commentId);
    if (!c) return;

    await supabaseAdmin.from("comments").insert({
        platform,
        external_id: c.id,
        post_external_id: postExternalId,
        author: c.author,
        message: c.message,
        category: classifyComment(c.message),
        status: "new",
        is_synced: true,
        created_at: c.createdTime,
    });
}

function verifySignature(body: Buffer, signature: string, secret: string): boolean {
    if (!signature) return false;
    const expected = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
    try {
        return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    } catch {
        return false;
    }
}