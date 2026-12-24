import { supabaseAdmin } from "./supabase.js";
import {
    publishToFacebook,
    publishToInstagram,
    metaConfigured,
} from "./meta.js";

const CHECK_INTERVAL_MS = 30_000;

type PublishStatus =
    | "published"
    | "failed"
    | "partially_published";

interface PlatformResult {
    id?: string;
    error?: string;
}

interface PublishOutcome {
    id: string;
    status: PublishStatus;
    results: Record<string, PlatformResult>;
}

type ExternalIds = Record<string, PlatformResult>;

function getExternalIds(value: unknown): ExternalIds {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return {};
    }

    return value as ExternalIds;
}

function hasPublishedSuccessfully(result: PlatformResult | undefined) {
    return typeof result?.id === "string" && result.id.length > 0;
}

function getPublishError(results: ExternalIds): string | null {
    const errors = Object.fromEntries(
        Object.entries(results)
            .filter(([, result]) => result.error)
            .map(([platform, result]) => [platform, result.error])
    );

    return Object.keys(errors).length > 0
        ? JSON.stringify(errors)
        : null;
}

/**
 * Find scheduled posts whose scheduled time has arrived.
 * Each post is atomically claimed before publishing.
 */
export async function processDueScheduledPosts(): Promise<PublishOutcome[]> {
    const { data: settings, error: settingsError } = await supabaseAdmin
        .from("settings")
        .select("auto_publish,emergency_stop,photo_publishing_mode,photo_auto_publish_enabled")
        .eq("id", 1)
        .single();

    if (settingsError) {
        console.error("[scheduler] settings lookup failed:", settingsError.message);
        return [];
    }
    if (settings?.emergency_stop || !settings?.auto_publish) {
        return [];
    }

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
        // Only one scheduler worker can claim a scheduled post.
        const { data: post, error: claimError } = await supabaseAdmin
            .from("posts")
            .update({ status: "publishing" })
            .eq("id", id)
            .eq("status", "scheduled")
            .select("*")
            .maybeSingle();

        if (claimError) {
            console.error(
                `[scheduler] claim ${id} failed:`,
                claimError.message
            );
            continue;
        }

        if (!post) continue;

        // Raw-photo posts have stricter safeguards than ordinary scheduled posts.
        if (post.external_ids?.source === "raw_photo") {
            const photoId = post.external_ids?.photo_id;
            const { data: photo, error: photoError } = await supabaseAdmin
                .from("photo_library")
                .select("consent_confirmed,privacy_reviewed,approved_for_auto,ai_requires_human_review,ai_sensitive_flags")
                .eq("id", photoId)
                .maybeSingle();

            const autoQueued = post.external_ids?.auto_queued === true;
            const humanApproved = photo?.consent_confirmed === true &&
                photo?.privacy_reviewed === true;
            const autoApproved = settings.photo_publishing_mode === "automatic" &&
                settings.photo_auto_publish_enabled === true &&
                photo?.approved_for_auto === true &&
                photo?.ai_requires_human_review !== true &&
                (!Array.isArray(photo?.ai_sensitive_flags) || photo.ai_sensitive_flags.length === 0);
            const safe = !photoError &&
                humanApproved &&
                (autoQueued ? autoApproved : true);

            if (!safe) {
                await supabaseAdmin.from("posts").update({
                    status: "needs_review",
                    scheduled_for: null,
                    publish_error: "Raw-photo automatic publishing safeguards were not satisfied. Administrator review is required."
                }).eq("id", post.id);

                if (photoId) {
                    await supabaseAdmin.from("photo_library")
                        .update({ status: "needs_review", updated_at: new Date().toISOString() })
                        .eq("id", photoId);
                }
                continue;
            }
        }

        try {
            const outcome = await publishOne(post);
            outcomes.push(outcome);
        } catch (error: unknown) {
            const message =
                error instanceof Error ? error.message : String(error);

            console.error(`[scheduler] unexpected error for ${id}:`, message);

            const { error: updateError } = await supabaseAdmin
                .from("posts")
                .update({
                    status: "failed",
                    publish_error: message,
                })
                .eq("id", id);

            if (updateError) {
                console.error(
                    `[scheduler] could not save failure for ${id}:`,
                    updateError.message
                );
            }

            outcomes.push({
                id,
                status: "failed",
                results: { scheduler: { error: message } },
            });
        }
    }

    return outcomes;
}

/**
 * Publish a post to its requested platforms.
 *
 * Previously successful platform IDs are retained and skipped on retry.
 * This prevents duplicate publishing after a partial failure.
 */
async function publishOne(post: any): Promise<PublishOutcome> {
    const platforms: string[] = Array.isArray(post.platforms)
        ? post.platforms
        : [];

    const results: ExternalIds = {
        ...getExternalIds(post.external_ids),
    };

    let success = 0;
    let failure = 0;

    for (const platform of platforms) {
        // Do not publish again to a platform that already succeeded.
        if (hasPublishedSuccessfully(results[platform])) {
            success++;
            continue;
        }

        try {
            if (platform === "facebook") {
                if (!metaConfigured().facebook) {
                    throw new Error("Facebook is not configured");
                }

                // FIX APPLIED: Passed post.media_url to Facebook
                const result = await publishToFacebook(post.content, post.media_url);

                results.facebook = { id: result.id };
                success++;
            } else if (platform === "instagram") {
                if (!metaConfigured().instagram) {
                    throw new Error("Instagram is not configured");
                }

                if (!post.media_url) {
                    throw new Error("Instagram requires a media_url");
                }

                const result = await publishToInstagram(
                    post.content,
                    post.media_url
                );

                results.instagram = { id: result.id };
                success++;
            } else {
                results[platform] = {
                    error: `Unknown platform: ${platform}`,
                };
                failure++;
            }
        } catch (error: unknown) {
            const message =
                error instanceof Error ? error.message : String(error);

            results[platform] = { error: message };
            failure++;
        }
    }

    if (platforms.length === 0) {
        results.scheduler = { error: "No publishing platforms were selected" };
        failure++;
    }

    const status: PublishStatus =
        success > 0 && failure === 0
            ? "published"
            : success > 0
                ? "partially_published"
                : "failed";

    const update: Record<string, unknown> = {
        status,
        external_ids: results,
        publish_error: getPublishError(results),
    };

    // Keep the date if at least one platform has successfully published.
    if (success > 0) {
        update.published_at = post.published_at ?? new Date().toISOString();
    }

    const { error: saveError } = await supabaseAdmin
        .from("posts")
        .update(update)
        .eq("id", post.id);

    if (saveError) {
        // Do not blindly retry: Meta may already have accepted a post.
        // Leave a clear log so the publishing result can be checked manually.
        console.error(
            `[scheduler] CRITICAL: publishing result for ${post.id} could not be saved. Check Meta before retrying.`,
            saveError.message,
            results
        );
    }

    if (post.external_ids?.source === "raw_photo" && post.external_ids?.photo_id) {
        const photoId = post.external_ids.photo_id;
        const at = new Date().toISOString();
        const historyResult = status === "published" ? "published" : "failed";
        const historyError = getPublishError(results);

        await supabaseAdmin.from("photo_library").update({
            status: status === "published" ? "published" : "failed",
            updated_at: at
        }).eq("id", photoId);

        await supabaseAdmin.from("photo_publish_history").insert({
            photo_id: photoId,
            post_id: post.id,
            platforms,
            result: historyResult,
            error_message: historyError,
            published_at: status === "published" ? at : null
        });
    }

    console.log(`[scheduler] ${post.id} -> ${status}`, results);

    return {
        id: post.id,
        status,
        results,
    };
}

/**
 * Recover posts left in "publishing" after a server restart.
 *
 * We mark them failed for manual checking rather than automatically
 * retrying, because Meta may already have accepted the publication.
 */
async function recoverStuckPublishing(): Promise<void> {
    const { data, error } = await supabaseAdmin
        .from("posts")
        .select("id")
        .eq("status", "publishing");

    if (error) {
        console.error(
            "[scheduler] could not find stuck posts:",
            error.message
        );
        return;
    }

    if (!data?.length) return;

    console.warn(
        `[scheduler] recovering ${data.length} stuck publishing post(s)`
    );

    const { error: updateError } = await supabaseAdmin
        .from("posts")
        .update({
            status: "failed",
            publish_error:
                "Publishing was interrupted by a server restart. Check Facebook and Instagram before retrying to avoid duplicate posts.",
        })
        .eq("status", "publishing");

    if (updateError) {
        console.error(
            "[scheduler] could not recover stuck posts:",
            updateError.message
        );
    }
}

let timer: NodeJS.Timeout | null = null;
let schedulerStarting = false;

/**
 * Recover interrupted posts first, then start the scheduled publishing loop.
 */
export function startScheduler(): void {
    if (timer || schedulerStarting) return;

    schedulerStarting = true;

    void (async () => {
        try {
            await recoverStuckPublishing();

            await processDueScheduledPosts();

            timer = setInterval(() => {
                processDueScheduledPosts().catch((error) => {
                    console.error("[scheduler] tick failed:", error);
                });
            }, CHECK_INTERVAL_MS);

            timer.unref?.();

            console.log(
                `[scheduler] started (every ${CHECK_INTERVAL_MS / 1000}s)`
            );
        } catch (error) {
            console.error("[scheduler] startup failed:", error);
        } finally {
            schedulerStarting = false;
        }
    })();
}

export function stopScheduler(): void {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}