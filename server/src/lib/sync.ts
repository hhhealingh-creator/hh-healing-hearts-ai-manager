import { supabaseAdmin } from "./supabase.js";
import { classifyComment } from "./classify.js";
import {
    fetchFacebookPageData,
    fetchInstagramAccountData,
    fetchFacebookComments,
    fetchInstagramComments,
    metaConfigured,
} from "./meta.js";

export interface SyncResult {
    platform: "facebook" | "instagram";
    account: string;
    posts: number;
    comments: number;
    error?: string;
}

async function upsertAccount(platform: "facebook" | "instagram", fields: {
    name: string;
    handle?: string | null;
    followers: number;
}) {
    const { data: existing, error: findErr } = await supabaseAdmin
        .from("accounts").select("id").eq("platform", platform).maybeSingle();
    if (findErr) throw findErr;

    const row = {
        platform,
        name: fields.name || platform,
        handle: fields.handle ?? null,
        followers: fields.followers,
        status: "connected",
        publishing_enabled: true,
        last_synced_at: new Date().toISOString(),
    };

    if (existing) {
        const { error } = await supabaseAdmin.from("accounts").update(row).eq("id", existing.id);
        if (error) throw error;
    } else {
        const { error } = await supabaseAdmin.from("accounts").insert(row);
        if (error) throw error;
    }
}

async function upsertPost(row: {
    platform: "facebook" | "instagram";
    external_id: string;
    content: string;
    created_at: string;
    metrics: Record<string, number>;
}) {
    const { data: existing, error: findErr } = await supabaseAdmin
        .from("posts").select("id")
        .eq("platform", row.platform).eq("external_id", row.external_id).maybeSingle();
    if (findErr) throw findErr;

    const payload = {
        platform: row.platform,
        external_id: row.external_id,
        content: row.content,
        platforms: [row.platform],
        status: "published" as const,
        published_at: row.created_at,
        created_at: row.created_at,
        metrics: row.metrics,
        is_synced: true,
    };

    if (existing) {
        const { error } = await supabaseAdmin.from("posts").update(payload).eq("id", existing.id);
        if (error) throw error;
    } else {
        const { error } = await supabaseAdmin.from("posts").insert(payload);
        if (error) throw error;
    }
}

async function upsertComment(row: {
    platform: "facebook" | "instagram";
    external_id: string;
    post_external_id: string | null;
    author: string;
    message: string;
    created_at: string;
    parent_external_id?: string | null;
}) {
    const { data: existing, error: findErr } = await supabaseAdmin
        .from("comments").select("id, status, reply, assigned_to")
        .eq("platform", row.platform).eq("external_id", row.external_id).maybeSingle();
    if (findErr) throw findErr;

    if (existing) {
        // Only refresh platform-controlled fields; don't clobber local status / reply / assignee.
        const { error } = await supabaseAdmin.from("comments").update({
            author: row.author,
            message: row.message,
            post_external_id: row.post_external_id,
        }).eq("id", existing.id);
        if (error) throw error;
        return;
    }

    const { error } = await supabaseAdmin.from("comments").insert({
        platform: row.platform,
        external_id: row.external_id,
        post_external_id: row.post_external_id,
        parent_external_id: row.parent_external_id ?? null,
        author: row.author,
        message: row.message,
        category: classifyComment(row.message),
        status: "new",
        is_synced: true,
        created_at: row.created_at,
    });
    if (error) throw error;
}

export async function syncFacebook(): Promise<SyncResult> {
    if (!metaConfigured().facebook) {
        return { platform: "facebook", account: "", posts: 0, comments: 0, error: "Facebook not configured" };
    }
    const page = await fetchFacebookPageData();
    await upsertAccount("facebook", { name: page.name, followers: page.followers });

    let comments = 0;
    for (const post of page.posts) {
        await upsertPost({
            platform: "facebook",
            external_id: post.id,
            content: post.content,
            created_at: post.createdTime,
            metrics: { likes: post.metrics.likes, comments: post.metrics.comments, shares: post.metrics.shares },
        });
        try {
            const rows = await fetchFacebookComments(post.id);
            for (const c of rows) {
                await upsertComment({
                    platform: "facebook",
                    external_id: c.id,
                    post_external_id: post.id,
                    parent_external_id: c.parentId ?? null,
                    author: c.author,
                    message: c.message,
                    created_at: c.createdTime,
                });
                comments++;
            }
        } catch (e) {
            console.warn(`[sync] FB comments for ${post.id} failed:`, (e as Error).message);
        }
    }
    return { platform: "facebook", account: page.name, posts: page.posts.length, comments };
}

export async function syncInstagram(): Promise<SyncResult> {
    if (!metaConfigured().instagram) {
        return { platform: "instagram", account: "", posts: 0, comments: 0, error: "Instagram not configured" };
    }
    const ig = await fetchInstagramAccountData();
    await upsertAccount("instagram", { name: ig.username, handle: ig.username, followers: ig.followers });

    let comments = 0;
    for (const post of ig.posts) {
        await upsertPost({
            platform: "instagram",
            external_id: post.id,
            content: post.content,
            created_at: post.createdTime,
            metrics: { likes: post.metrics.likes, comments: post.metrics.comments },
        });
        try {
            const rows = await fetchInstagramComments(post.id);
            for (const c of rows) {
                await upsertComment({
                    platform: "instagram",
                    external_id: c.id,
                    post_external_id: post.id,
                    parent_external_id: c.parentId ?? null,
                    author: c.author,
                    message: c.message,
                    created_at: c.createdTime,
                });
                comments++;
            }
        } catch (e) {
            console.warn(`[sync] IG comments for ${post.id} failed:`, (e as Error).message);
        }
    }
    return { platform: "instagram", account: ig.username, posts: ig.posts.length, comments };
}

export async function syncAll(): Promise<SyncResult[]> {
    const [fb, ig] = await Promise.allSettled([syncFacebook(), syncInstagram()]);
    return [fb, ig].map((r, i) =>
        r.status === "fulfilled"
            ? r.value
            : {
                platform: i === 0 ? "facebook" : "instagram", account: "", posts: 0, comments: 0,
                error: (r.reason as Error)?.message ?? String(r.reason)
            } as SyncResult,
    );
}