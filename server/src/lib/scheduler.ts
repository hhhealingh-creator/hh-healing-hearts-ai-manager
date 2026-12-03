// lib/scheduler.ts
import { supabaseAdmin } from "./supabase.js";
import {
    publishToFacebook,
    publishToInstagram,
    metaConfigured,
} from "./meta.js";

const CHECK_INTERVAL_MS = 30_000; // every 30s

interface PublishOutcome {
    id: string;
    status: "published" | "failed" | "needs_review";
    results: Record<string, { id?: string; error?: string }>;
}

/**
 * Find every scheduled post whose time has come, atomically claim it,
 * then publish to each requested platform.
 */
export async function processDueScheduledPosts(): Promise<PublishOutcome[]> {
    const now = new Date().toISOString();

    const { data: candidates, error } = await supabaseAdmin
        .from("posts")
        .select("id")
        .eq("status", "scheduled")
        .not("scheduled_for", "is", null)
        .lte("scheduled_for", now)
        .order("scheduled_for", { ascending: true })
        .limit(50);

    if (error) {
        console.error("[scheduler] due-post query failed:", error.message);
        return [];
    }
    if (!candidates?.length) return [];

    const outcomes: PublishOutcome[] = [];

    for (const { id } of candidates) {
        // Atomic claim: update only if still 'scheduled'.
        // Two workers racing → only one wins.
        const { data: post, error: claimErr } = await supabaseAdmin
            .from("posts")
            .update({ status: "publishing" })
            .eq("id", id)
            .eq("status", "scheduled")
            .select("*")
            .maybeSingle();

        if (claimErr) {
            console.error(`[scheduler] claim ${id} failed:`, claimErr.message);
            continue;
        }
        if (!post) continue; // someone else got it

        try {
            outcomes.push(await publishOne(post));
        } catch (e: any) {
            const msg = e?.message ?? String(e);
            console.error(`[scheduler] publish ${id} threw:`, msg);
            await supabaseAdmin
                .from("posts")
                .update({ status: "failed", publish_error: msg })
                .eq("id", id);
            outcomes.push({ id, status: "failed", results: { _: { error: msg } } });
        }
    }

    return outcomes;
}

async function publishOne(post: any): Promise<PublishOutcome> {
    const platforms: string[] = Array.isArray(post.platforms) ? post.platforms : [];
    const results: Record<string, { id?: string; error?: string }> = {};
    let success = 0;
    let failure = 0;

    for (const platform of platforms) {
        try {
            if (platform === "facebook") {
                if (!metaConfigured().facebook) throw new Error("Facebook not configured");
                const r = await publishToFacebook(post.content);
                results.facebook = { id: r.id };
                success++;
            } else if (platform === "instagram") {
                if (!metaConfigured().instagram) throw new Error("Instagram not configured");
                if (!post.media_url) throw new Error("Instagram requires media_url");
                const r = await publishToInstagram(post.content, post.media_url);
                results.instagram = { id: r.id };
                success++;
            } else {
                results[platform] = { error: `Unknown platform: ${platform}` };
                failure++;
            }
        } catch (e: any) {
            results[platform] = { error: e?.message ?? String(e) };
            failure++;
        }
    }

    const status: PublishOutcome["status"] =
        success > 0 && failure === 0 ? "published"
            : success === 0 ? "failed"
                : "needs_review"; // partial success

    const update: Record<string, any> = {
        status,
        external_ids: results,
        publish_error:
            status === "published"
                ? null
                : JSON.stringify(
                    Object.fromEntries(
                        Object.entries(results)
                            .filter(([, v]) => v.error)
                            .map(([k, v]) => [k, v.error])
                    )
                ),
    };
    if (status !== "failed") update.published_at = new Date().toISOString();

    await supabaseAdmin.from("posts").update(update).eq("id", post.id);

    console.log(`[scheduler] ${post.id} -> ${status}`, results);
    return { id: post.id, status, results };
}

/**
 * On startup, reset any rows stuck in 'publishing' (process died mid-publish).
 * We mark them 'failed' rather than retrying so we never double-post.
 */
async function recoverStuckPublishing() {
    const { data } = await supabaseAdmin
        .from("posts")
        .select("id")
        .eq("status", "publishing");
    if (!data?.length) return;

    console.warn(`[scheduler] recovering ${data.length} stuck 'publishing' post(s)`);
    await supabaseAdmin
        .from("posts")
        .update({
            status: "failed",
            publish_error:
                "Interrupted during publish (server restart). Verify on Meta and retry manually.",
        })
        .eq("status", "publishing");
}

let timer: NodeJS.Timeout | null = null;

export function startScheduler() {
    if (timer) return;
    recoverStuckPublishing().catch((e) =>
        console.error("[scheduler] recover failed:", e)
    );
    // First tick immediately, then every interval
    processDueScheduledPosts().catch((e) =>
        console.error("[scheduler] tick failed:", e)
    );
    timer = setInterval(() => {
        processDueScheduledPosts().catch((e) =>
            console.error("[scheduler] tick failed:", e)
        );
    }, CHECK_INTERVAL_MS);
    timer.unref?.();
    console.log(`[scheduler] started (every ${CHECK_INTERVAL_MS / 1000}s)`);
}

export function stopScheduler() {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}