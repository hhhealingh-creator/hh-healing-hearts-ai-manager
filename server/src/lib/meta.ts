// lib/meta.ts
// Thin wrapper around the Meta Graph API.
// Exports:
//   metaStatus()                       -> shape consumed by Integrations.tsx
//   fetchFacebookPageInsights()        -> GET /{page-id}/insights
//   fetchInstagramAccountInsights()    -> GET /{ig-id}/insights
//   fetchFacebookFollowers()           -> GET /{page-id}?fields=followers_count
//   fetchInstagramFollowers()          -> GET /{ig-id}?fields=followers_count
//   fetchFacebookPageData()            -> aggregated page data (posts, KPIs)
//   fetchInstagramAccountData()        -> aggregated IG data (media, KPIs)
//   fetchMetaOverview()                -> combined shape for UI
//   publishToFacebook(message)         -> POST /{page-id}/feed
//   publishToInstagram(caption, img)   -> 2-step /media + /media_publish

const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

const ACCESS_TOKEN =
    process.env.META_ACCESS_TOKEN ||
    process.env.FB_ACCESS_TOKEN ||
    process.env.FACEBOOK_ACCESS_TOKEN ||
    "";

const PAGE_ID =
    process.env.META_PAGE_ID ||
    process.env.FB_PAGE_ID ||
    process.env.FACEBOOK_PAGE_ID ||
    "";

const IG_BUSINESS_ID =
    process.env.META_IG_BUSINESS_ID ||
    process.env.IG_BUSINESS_ID ||
    process.env.INSTAGRAM_BUSINESS_ID ||
    "";

function requireEnv(which: "page" | "instagram" | "any") {
    if (!ACCESS_TOKEN) throw new Error("META_ACCESS_TOKEN (or FB_ACCESS_TOKEN) is not set");
    if (which === "page" && !PAGE_ID) throw new Error("META_PAGE_ID is not set");
    if (which === "instagram" && !IG_BUSINESS_ID) throw new Error("META_IG_BUSINESS_ID is not set");
}

async function graphGet(path: string): Promise<any> {
    const sep = path.includes("?") ? "&" : "?";
    const res: any = await fetch(
        `${GRAPH}${path}${sep}access_token=${encodeURIComponent(ACCESS_TOKEN)}`
    );
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
        throw new Error(data?.error?.message || `Graph GET ${path} failed (${res.status})`);
    }
    return data;
}

async function graphPost(path: string, body: Record<string, unknown>): Promise<any> {
    const res: any = await fetch(`${GRAPH}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, access_token: ACCESS_TOKEN }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
        throw new Error(data?.error?.message || `Graph POST ${path} failed (${res.status})`);
    }
    return data;
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export function metaStatus() {
    const fbConnected = Boolean(PAGE_ID && ACCESS_TOKEN);
    const igConnected = Boolean(IG_BUSINESS_ID && ACCESS_TOKEN);
    return {
        connected: fbConnected || igConnected,
        facebook: { connected: fbConnected, pageId: PAGE_ID || undefined },
        instagram: { connected: igConnected, businessId: IG_BUSINESS_ID || undefined },
    };
}

// ---------------------------------------------------------------------------
// Raw insights (kept for back-compat)
// ---------------------------------------------------------------------------

export async function fetchFacebookPageInsights(): Promise<unknown> {
    requireEnv("page");
    const since = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);
    const until = Math.floor(Date.now() / 1000);
    const metrics = "page_post_engagements,page_follows";
    const data = await graphGet(
        `/${PAGE_ID}/insights?metric=${metrics}&period=day&since=${since}&until=${until}`
    );
    return data.data;
}

export async function fetchInstagramAccountInsights(): Promise<unknown> {
    requireEnv("instagram");
    const metrics = "reach,profile_views";
    const data = await graphGet(`/${IG_BUSINESS_ID}/insights?metric=${metrics}&period=day`);
    return data.data;
}

// ---------------------------------------------------------------------------
// Followers
// ---------------------------------------------------------------------------

export async function fetchFacebookFollowers(): Promise<number> {
    requireEnv("page");
    const data = await graphGet(`/${PAGE_ID}?fields=followers_count`);
    return Number(data.followers_count ?? 0);
}

export async function fetchInstagramFollowers(): Promise<number> {
    requireEnv("instagram");
    const data = await graphGet(`/${IG_BUSINESS_ID}?fields=followers_count`);
    return Number(data.followers_count ?? 0);
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

export async function publishToFacebook(message: string): Promise<{ id: string }> {
    requireEnv("page");
    const data = await graphPost(`/${PAGE_ID}/feed`, { message });
    return { id: data.id };
}

export async function publishToInstagram(
    caption: string,
    imageUrl?: string | null
): Promise<{ id: string }> {
    requireEnv("instagram");
    if (!imageUrl) {
        throw new Error("Instagram publishing requires a media_url (public image URL)");
    }
    const container = await graphPost(`/${IG_BUSINESS_ID}/media`, {
        image_url: imageUrl,
        caption,
    });
    const creationId: string | undefined = container.id;
    if (!creationId) throw new Error("Instagram media container creation returned no id");
    const published = await graphPost(`/${IG_BUSINESS_ID}/media_publish`, {
        creation_id: creationId,
    });
    return { id: published.id };
}

// ---------------------------------------------------------------------------
// Aggregated real data — this is what the UI consumes
// ---------------------------------------------------------------------------

export interface FacebookPageData {
    name: string;
    followers: number;
    reach: number;
    impressions: number;
    engagement: number;
    posts: Array<{
        id: string;
        content: string;
        createdTime: string;
        metrics: { likes: number; comments: number; shares: number };
    }>;
}

export interface InstagramAccountData {
    username: string;
    followers: number;
    reach: number;
    impressions: number;
    profileViews: number;
    posts: Array<{
        id: string;
        content: string;
        createdTime: string;
        metrics: { likes: number; comments: number };
    }>;
}

export interface MetaOverview {
    kpis: {
        followers: number;
        reach: number;
        engagement: number;
        impressions: number;
        engagementRate: number;
    };
    facebook: FacebookPageData | null;
    instagram: InstagramAccountData | null;
    recent: Array<{
        id: string;
        content: string;
        platform: "facebook" | "instagram";
        createdTime: string;
        metrics: any;
    }>;
    fetchedAt: string;
}

async function tryGraphGet(path: string): Promise<any[]> {
    try {
        const data = await graphGet(path);
        return data.data || [];
    } catch {
        return [];
    }
}

function sumMetric(insights: any[], name: string): number {
    const m = insights.find((i) => i.name === name);
    return (m?.values || []).reduce(
        (acc: number, v: any) => acc + (Number(v.value) || 0),
        0
    );
}

export async function fetchFacebookPageData(): Promise<FacebookPageData> {
    requireEnv("page");

    const page = await graphGet(`/${PAGE_ID}?fields=name,followers_count`);

    const since = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);
    const until = Math.floor(Date.now() / 1000);

    const insights = await tryGraphGet(
        `/${PAGE_ID}/insights?metric=page_post_engagements,page_impressions,page_impressions_unique&period=day&since=${since}&until=${until}`
    );

    const postsData = await tryGraphGet(
        `/${PAGE_ID}/posts?fields=id,message,created_time,shares,likes.summary(true),comments.summary(true)&limit=10`
    );

    return {
        name: page.name || "",
        followers: Number(page.followers_count ?? 0),
        engagement: sumMetric(insights, "page_post_engagements"),
        impressions: sumMetric(insights, "page_impressions"),
        reach: sumMetric(insights, "page_impressions_unique"),
        posts: postsData.map((p: any) => ({
            id: p.id,
            content: p.message || "",
            createdTime: p.created_time,
            metrics: {
                likes: p.likes?.summary?.total_count ?? 0,
                comments: p.comments?.summary?.total_count ?? 0,
                shares: p.shares?.count ?? 0,
            },
        })),
    };
}

export async function fetchInstagramAccountData(): Promise<InstagramAccountData> {
    requireEnv("instagram");

    const account = await graphGet(`/${IG_BUSINESS_ID}?fields=username,followers_count`);

    const since = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);
    const until = Math.floor(Date.now() / 1000);

    // `impressions` is deprecated on some accounts — retry without it if needed.
    let insights = await tryGraphGet(
        `/${IG_BUSINESS_ID}/insights?metric=reach,impressions,profile_views&period=day&since=${since}&until=${until}`
    );
    if (!insights.find((i: any) => i.name === "impressions")) {
        insights = await tryGraphGet(
            `/${IG_BUSINESS_ID}/insights?metric=reach,profile_views&period=day&since=${since}&until=${until}`
        );
    }

    const mediaData = await tryGraphGet(
        `/${IG_BUSINESS_ID}/media?fields=id,caption,timestamp,like_count,comments_count&limit=10`
    );

    return {
        username: account.username || "",
        followers: Number(account.followers_count ?? 0),
        reach: sumMetric(insights, "reach"),
        impressions: sumMetric(insights, "impressions"),
        profileViews: sumMetric(insights, "profile_views"),
        posts: mediaData.map((m: any) => ({
            id: m.id,
            content: m.caption || "",
            createdTime: m.timestamp,
            metrics: {
                likes: Number(m.like_count ?? 0),
                comments: Number(m.comments_count ?? 0),
            },
        })),
    };
}

export async function fetchMetaOverview(): Promise<MetaOverview> {
    const [fb, ig] = await Promise.allSettled([
        fetchFacebookPageData(),
        fetchInstagramAccountData(),
    ]);

    const fbData = fb.status === "fulfilled" ? fb.value : null;
    const igData = ig.status === "fulfilled" ? ig.value : null;

    const followers = (fbData?.followers ?? 0) + (igData?.followers ?? 0);
    const reach = (fbData?.reach ?? 0) + (igData?.reach ?? 0);
    const impressions = (fbData?.impressions ?? 0) + (igData?.impressions ?? 0);

    const igEngagement = (igData?.posts || []).reduce(
        (acc, p) => acc + p.metrics.likes + p.metrics.comments,
        0
    );
    const engagement = (fbData?.engagement ?? 0) + igEngagement;

    const engagementRate =
        impressions > 0 ? Math.round((engagement / impressions) * 10000) / 100 : 0;

    const recent = [
        ...(fbData?.posts || []).map((p) => ({
            id: p.id,
            content: p.content,
            platform: "facebook" as const,
            createdTime: p.createdTime,
            metrics: p.metrics,
        })),
        ...(igData?.posts || []).map((p) => ({
            id: p.id,
            content: p.content,
            platform: "instagram" as const,
            createdTime: p.createdTime,
            metrics: p.metrics,
        })),
    ]
        .sort((a, b) => (b.createdTime || "").localeCompare(a.createdTime || ""))
        .slice(0, 10);

    return {
        kpis: { followers, reach, engagement, impressions, engagementRate },
        facebook: fbData,
        instagram: igData,
        recent,
        fetchedAt: new Date().toISOString(),
    };
}

// ---------------------------------------------------------------------------
// NEW: paginated GET + single-item lookups (needed by sync + webhooks)
// ---------------------------------------------------------------------------

async function graphGetAll(path: string): Promise<any[]> {
    const out: any[] = [];
    let url: string | null = `${GRAPH}${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(ACCESS_TOKEN)}`;
    while (url) {
        const res: any = await fetch(url);
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok || data?.error) {
            throw new Error(data?.error?.message || `Graph GET ${path} failed (${res.status})`);
        }
        out.push(...(data.data ?? []));
        url = data.paging?.next ?? null;
    }
    return out;
}

export function metaConfigured() {
    return {
        facebook: Boolean(PAGE_ID && ACCESS_TOKEN),
        instagram: Boolean(IG_BUSINESS_ID && ACCESS_TOKEN),
    };
}

export interface MetaComment {
    id: string;
    author: string;
    message: string;
    createdTime: string;
    permalink?: string | null;
    parentId?: string | null;
}

export async function fetchFacebookComments(postId: string): Promise<MetaComment[]> {
    requireEnv("page");
    const rows = await graphGetAll(
        `/${postId}/comments?fields=id,message,from,created_time,permalink_url,parent&limit=100`
    );
    return rows.map((c: any) => ({
        id: c.id,
        author: c.from?.name || "Facebook user",
        message: c.message || "",
        createdTime: c.created_time,
        permalink: c.permalink_url ?? null,
        parentId: c.parent?.id ?? null,
    }));
}

export async function fetchFacebookCommentById(commentId: string): Promise<MetaComment | null> {
    requireEnv("page");
    try {
        const c = await graphGet(
            `/${commentId}?fields=id,message,from,created_time,permalink_url,parent`
        );
        return {
            id: c.id,
            author: c.from?.name || "Facebook user",
            message: c.message || "",
            createdTime: c.created_time,
            permalink: c.permalink_url ?? null,
            parentId: c.parent?.id ?? null,
        };
    } catch {
        return null;
    }
}

export async function fetchInstagramComments(mediaId: string): Promise<MetaComment[]> {
    requireEnv("instagram");
    const rows = await graphGetAll(
        `/${mediaId}/comments?fields=id,text,username,timestamp,replies{id,text,username,timestamp}&limit=100`
    );
    const out: MetaComment[] = [];
    for (const c of rows) {
        out.push({
            id: c.id,
            author: c.username || "Instagram user",
            message: c.text || "",
            createdTime: c.timestamp,
        });
        for (const r of c.replies?.data ?? []) {
            out.push({
                id: r.id,
                author: r.username || "Instagram user",
                message: r.text || "",
                createdTime: r.timestamp,
                parentId: c.id,
            });
        }
    }
    return out;
}

export async function fetchInstagramCommentById(
    commentId: string
): Promise<MetaComment | null> {
    requireEnv("instagram");
    try {
        const c = await graphGet(
            `/${commentId}?fields=id,text,username,timestamp,media`
        );
        return {
            id: c.id,
            author: c.username || "Instagram user",
            message: c.text || "",
            createdTime: c.timestamp,
        };
    } catch {
        return null;
    }
}

export async function replyToFacebookComment(commentId: string, message: string) {
    requireEnv("page");
    const data = await graphPost(`/${commentId}/comments`, { message });
    return { id: data.id as string };
}

export async function replyToInstagramComment(commentId: string, message: string) {
    requireEnv("instagram");
    const data = await graphPost(`/${commentId}/replies`, { message });
    return { id: data.id as string };
}