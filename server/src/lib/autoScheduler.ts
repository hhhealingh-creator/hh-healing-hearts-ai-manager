import { supabaseAdmin } from "./supabase.js";
import { aiEnabled, draftPost } from "./ai.js";
import { generateImageAndStore, imageGenEnabled } from "./ai-image.js";
import { getUpcomingPostSlots } from "./contentCalendar.js";

let timer: NodeJS.Timeout | null = null;
let lastRunAt: string | null = null;
let lastError: string | null = null;
let lastResult: { planned: number; published: number; errors: string[] } | null = null;

export function getSchedulerStatus() {
    return { running: !!timer, lastRunAt, lastError, lastResult };
}

// ---------------------------------------------------------------------------
// PUBLISH DUE POSTS
// ---------------------------------------------------------------------------

export async function publishDuePosts(): Promise<{
    processed: number;
    results: Array<{ id: string; ok: boolean; error?: string }>;
}> {
    const { data: settings } = await supabaseAdmin
        .from("settings").select("*").eq("id", 1).single();
    if (settings?.emergency_stop) throw new Error("Emergency stop is ON. Publishing disabled.");
    if (!settings?.auto_publish) throw new Error("Auto-publish is OFF in Settings.");

    const { data: agent } = await supabaseAdmin
        .from("agents").select("*").eq("id", "publishing").single();
    if (!agent?.enabled) throw new Error("Publishing agent disabled.");

    const { data: due } = await supabaseAdmin
        .from("posts").select("*")
        .eq("status", "scheduled")
        .lte("scheduled_for", new Date().toISOString())
        .order("scheduled_for");

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    const { publishToFacebook, publishToInstagram } = await import("./meta.js");

    for (const post of due ?? []) {
        await supabaseAdmin.from("posts").update({ status: "publishing" }).eq("id", post.id);
        try {
            for (const platform of post.platforms as string[]) {
                if (platform === "facebook") await publishToFacebook(post.content);
                if (platform === "instagram") await publishToInstagram(post.content, post.media_url);
            }
            await supabaseAdmin.from("posts").update({
                status: "published", published_at: new Date().toISOString(),
            }).eq("id", post.id);
            results.push({ id: post.id, ok: true });
        } catch (e: any) {
            await supabaseAdmin.from("posts").update({
                status: "failed", publish_error: e.message,
            }).eq("id", post.id);
            results.push({ id: post.id, ok: false, error: e.message });
        }
    }

    const okCount = results.filter((r) => r.ok).length;
    if (okCount > 0) {
        await supabaseAdmin.from("agents").update({
            tasks_today: ((agent as any).tasks_today ?? 0) + okCount,
            last_run_at: new Date().toISOString(),
        }).eq("id", "publishing");
    }

    return { processed: results.length, results };
}

// ---------------------------------------------------------------------------
// PLAN UPCOMING POSTS FROM THE CALENDAR
// ---------------------------------------------------------------------------

export async function planUpcomingPosts(
    daysAhead = 7
): Promise<{ planned: number; errors: string[] }> {
    const slots = getUpcomingPostSlots(daysAhead);
    const errors: string[] = [];
    let planned = 0;

    for (const slot of slots) {
        const iso = slot.scheduledFor.toISOString();

        const { data: existing } = await supabaseAdmin
            .from("posts").select("id")
            .eq("scheduled_for", iso).maybeSingle();
        if (existing) continue;

        let content: string;
        if (aiEnabled()) {
            try {
                content = await draftPost(
                    `${slot.programArea} — ${slot.theme}`,
                    "warm, hopeful, community-focused nonprofit tone"
                );
            } catch (e: any) {
                errors.push(`AI draft failed for ${iso}: ${e.message}`);
                continue;
            }
        } else {
            content =
                `This month we're focusing on ${slot.programArea}: ${slot.theme}.\n\n` +
                `${slot.hashtags.join(" ")}`;
        }

        let mediaUrl: string | null = null;
        if (imageGenEnabled()) {
            try {
                mediaUrl = await generateImageAndStore({
                    prompt: `${slot.programArea} — ${slot.theme}. Community nonprofit outreach.`,
                    style:
                        "professional marketing flyer background, warm hopeful, " +
                        "vibrant colors, no text, no logos, blank space at top",
                    size: "1024x1024",
                    quality: "medium",
                    addLogo: true,
                });
            } catch (e: any) {
                errors.push(`Image gen failed for ${iso}: ${e.message}`);
            }
        }

        const platforms: Array<"facebook" | "instagram"> = mediaUrl
            ? ["facebook", "instagram"]
            : ["facebook"];

        const { error } = await supabaseAdmin.from("posts").insert({
            content,
            platforms,
            media_url: mediaUrl,
            status: "scheduled",
            scheduled_for: iso,
            published_at: null,
            external_ids: { program_area: slot.programArea, source: "ai_scheduler" },
            publish_error: null,
        });

        if (error) errors.push(`Insert failed for ${iso}: ${error.message}`);
        else planned++;
    }

    return { planned, errors };
}

// ---------------------------------------------------------------------------
// TICK
// ---------------------------------------------------------------------------

export async function runSchedulerTick(daysAhead = 7) {
    const errors: string[] = [];
    let planned = 0;
    let published = 0;

    try {
        const p = await planUpcomingPosts(daysAhead);
        planned = p.planned;
        errors.push(...p.errors);
    } catch (e: any) {
        errors.push(`Plan error: ${e.message}`);
    }

    try {
        const r = await publishDuePosts();
        published = r.results.filter((x) => x.ok).length;
    } catch (e: any) {
        // non-fatal: emergency stop / auto-publish off is expected
        if (!/off|disabled|stop/i.test(e.message)) {
            errors.push(`Publish error: ${e.message}`);
        }
    }

    lastRunAt = new Date().toISOString();
    lastResult = { planned, published, errors };
    lastError = errors.length ? errors.join("; ") : null;
    return lastResult;
}

export function startAutoScheduler() {
    if (timer) return { running: true };
    // Run hourly; also run immediately on first start
    timer = setInterval(() => {
        runSchedulerTick().catch((e) => { lastError = e?.message || String(e); });
    }, 60 * 60 * 1000);
    runSchedulerTick().catch((e) => { lastError = e?.message || String(e); });
    return { running: true };
}

export function stopAutoScheduler() {
    if (timer) clearInterval(timer);
    timer = null;
    return { running: false };
}