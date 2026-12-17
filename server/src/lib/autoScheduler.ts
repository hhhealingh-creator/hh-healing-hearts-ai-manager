import { supabaseAdmin } from "./supabase.js";
import { aiEnabled, draftPost } from "./ai.js";
import { generateImageAndStore, imageGenEnabled } from "./ai-image.js";
import type { FlyerPurpose, ImageMood } from "./ai-image.js";
import { getUpcomingPostSlots } from "./contentCalendar.js";

let timer: NodeJS.Timeout | null = null;
let lastRunAt: string | null = null;
let lastError: string | null = null;
let lastResult: { planned: number; published: number; errors: string[] } | null = null;

export function getSchedulerStatus() {
    return { running: !!timer, lastRunAt, lastError, lastResult };
}

// ---------------------------------------------------------------------------
// PROGRAM-AREA → FLYER-PURPOSE MAPPING
// Keeps the flyer copy style on-brand for each core program.
// ---------------------------------------------------------------------------

function purposeForArea(programArea: string): FlyerPurpose {
    switch (programArea) {
        case "Maternal Health Services":
            return "awareness";
        case "Child Nutrition and Education":
            return "program";
        case "Community Advocacy and Campaigns":
            return "community-outreach";
        case "Women Empowerment":
            return "awareness";
        default:
            return "general";
    }
}

// ---------------------------------------------------------------------------
// THEME → MOOD MAPPING
// Small keyword heuristic so the visual tone matches the month's message.
// ---------------------------------------------------------------------------

function moodForTheme(theme: string): ImageMood {
    const t = theme.toLowerCase();
    if (/(celebrat|gratitude|grateful|joy|appreciat)/.test(t)) return "celebratory";
    if (/(hope|new year|fresh|forward)/.test(t)) return "hopeful";
    if (/(remember|reflect|quiet|mental health|self-care)/.test(t)) return "contemplative";
    if (/(urgent|campaign|advoca|drive|action|awareness)/.test(t)) return "urgent";
    if (/(dignif|respect|honor|legacy)/.test(t)) return "dignified";
    return "warm";
}

// ---------------------------------------------------------------------------
// PUBLISH DUE POSTS (unchanged)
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
                if (platform === "facebook") await publishToFacebook(post.content, post.media_url);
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
// Now generates a branded FLYER (not a photo) for every slot, with
// caption-consistent copy, purpose + mood tuned to program area + theme.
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

        // 1️⃣  Compose the social copy first — this becomes the flyer caption.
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

        // 2️⃣  Generate a branded flyer. The flyer pipeline strips hashtags /
        //     emojis / URLs from the caption and reshapes it into headline,
        //     body, CTA — so the image and the post copy are guaranteed to
        //     say the same thing.
        let mediaUrl: string | null = null;
        if (imageGenEnabled()) {
            try {
                mediaUrl = await generateImageAndStore({
                    kind: "flyer",
                    prompt:
                        `A warm, human-centred scene representing ${slot.programArea}: ` +
                        `${slot.theme}. Real people, real places, natural light.`,
                    caption: content,
                    purpose: purposeForArea(slot.programArea),
                    mood: moodForTheme(slot.theme),
                    aspectRatio: "square",      // 1:1 — works in FB + IG feed
                    quality: "medium",
                    addLogo: true,              // composites the gold/crimson/green footer bar
                });
            } catch (e: any) {
                errors.push(`Image gen failed for ${iso}: ${e.message}`);
            }
        }

        // 3️⃣  Instagram requires media; Facebook can post text-only.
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
            external_ids: {
                program_area: slot.programArea,
                source: "ai_scheduler",
                flyer_purpose: purposeForArea(slot.programArea),
                flyer_mood: moodForTheme(slot.theme),
            },
            publish_error: null,
        });

        if (error) errors.push(`Insert failed for ${iso}: ${error.message}`);
        else planned++;
    }

    return { planned, errors };
}

// ---------------------------------------------------------------------------
// TICK (unchanged)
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