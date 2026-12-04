
import { getMetaCredentials } from "./metaCredentials.js";

// ---------------------------------------------------------------------------
// GRAPH API CONFIGURATION
// ---------------------------------------------------------------------------

const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

// ---------------------------------------------------------------------------
// ACTIVE META CREDENTIALS
// ---------------------------------------------------------------------------

// Credentials are loaded from the encrypted database connection.
// Do not store Meta access tokens in frontend environment variables.

let ACCESS_TOKEN = "";
let PAGE_ID = "";
let IG_BUSINESS_ID = "";

// ---------------------------------------------------------------------------
// LOAD META CREDENTIALS
// ---------------------------------------------------------------------------

async function ensureMetaCredentials(): Promise<void> {
    const credentials = await getMetaCredentials();

    if (!credentials.connected) {
        ACCESS_TOKEN = "";
        PAGE_ID = "";
        IG_BUSINESS_ID = "";

        throw new Error(
            "Meta is not connected. Connect Meta from Integrations."
        );
    }

    ACCESS_TOKEN = credentials.pageAccessToken || "";
    PAGE_ID = credentials.pageId || "";
    IG_BUSINESS_ID = credentials.instagramBusinessId || "";

    if (!ACCESS_TOKEN || !PAGE_ID) {
        throw new Error(
            "Facebook Page credentials are missing. Reconnect Meta."
        );
    }
}

// ---------------------------------------------------------------------------
// VALIDATE PLATFORM CONNECTION
// ---------------------------------------------------------------------------

async function requireEnv(
    platform: "page" | "instagram"
): Promise<void> {
    await ensureMetaCredentials();

    if (platform === "page" && !PAGE_ID) {
        throw new Error(
            "Facebook Page is not connected. Connect Meta from Integrations."
        );
    }

    if (platform === "instagram" && !IG_BUSINESS_ID) {
        throw new Error(
            "Instagram Business is not connected. Connect Meta from Integrations."
        );
    }
}

// ---------------------------------------------------------------------------
// GRAPH API GET
// ---------------------------------------------------------------------------

async function graphGet(path: string): Promise<any> {
    await ensureMetaCredentials();

    const sep = path.includes("?") ? "&" : "?";

    const res = await fetch(
        `${GRAPH}${path}${sep}access_token=${encodeURIComponent(ACCESS_TOKEN)}`
    );

    const data: any = await res.json().catch(() => ({}));

    if (!res.ok || data?.error) {
        throw new Error(
            data?.error?.message ||
            `Graph GET ${path} failed (${res.status})`
        );
    }

    return data;
}

// ---------------------------------------------------------------------------
// GRAPH API POST
// ---------------------------------------------------------------------------

async function graphPost(
    path: string,
    body: Record<string, unknown>
): Promise<any> {
    await ensureMetaCredentials();

    const res = await fetch(`${GRAPH}${path}`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
        },
        body: JSON.stringify({
            ...body,
            access_token: ACCESS_TOKEN,
        }),
    });

    const data: any = await res.json().catch(() => ({}));

    if (!res.ok || data?.error) {
        throw new Error(
            data?.error?.message ||
            `Graph POST ${path} failed (${res.status})`
        );
    }

    return data;
}

// ---------------------------------------------------------------------------
// STATUS
// ---------------------------------------------------------------------------

// This synchronous status function is retained for backward compatibility.
// For the actual database-backed status, use getMetaStatus() from
// metaCredentials.ts in your integrations route.

export function metaStatus() {
    const fbConnected = Boolean(PAGE_ID && ACCESS_TOKEN);
    const igConnected = Boolean(IG_BUSINESS_ID && ACCESS_TOKEN);

    return {
        connected: fbConnected || igConnected,

        facebook: {
            connected: fbConnected,
            pageId: PAGE_ID || undefined,
        },

        instagram: {
            connected: igConnected,
            businessId: IG_BUSINESS_ID || undefined,
        },
    };
}

// ---------------------------------------------------------------------------
// RAW FACEBOOK INSIGHTS
// ---------------------------------------------------------------------------

export async function fetchFacebookPageInsights(): Promise<unknown> {
    await requireEnv("page");

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const metrics = "page_post_engagements,page_follows";

    const data = await graphGet(
        `/${PAGE_ID}/insights?metric=${metrics}&period=day&since=${since}&until=${until}`
    );

    return data.data;
}

// ---------------------------------------------------------------------------
// RAW INSTAGRAM INSIGHTS
// ---------------------------------------------------------------------------

export async function fetchInstagramAccountInsights(): Promise<unknown> {
    await requireEnv("instagram");

    const metrics = "reach,profile_views";

    const data = await graphGet(
        `/${IG_BUSINESS_ID}/insights?metric=${metrics}&period=day`
    );

    return data.data;
}

// ---------------------------------------------------------------------------
// FACEBOOK FOLLOWERS
// ---------------------------------------------------------------------------

export async function fetchFacebookFollowers(): Promise<number> {
    await requireEnv("page");

    const data = await graphGet(
        `/${PAGE_ID}?fields=followers_count`
    );

    return Number(data.followers_count ?? 0);
}

// ---------------------------------------------------------------------------
// INSTAGRAM FOLLOWERS
// ---------------------------------------------------------------------------

export async function fetchInstagramFollowers(): Promise<number> {
    await requireEnv("instagram");

    const data = await graphGet(
        `/${IG_BUSINESS_ID}?fields=followers_count`
    );

    return Number(data.followers_count ?? 0);
}

// ---------------------------------------------------------------------------
// FACEBOOK PUBLISHING
// ---------------------------------------------------------------------------

export async function publishToFacebook(
    message: string
): Promise<{ id: string }> {
    await requireEnv("page");

    const data = await graphPost(
        `/${PAGE_ID}/feed`,
        { message }
    );

    return {
        id: data.id,
    };
}

// ---------------------------------------------------------------------------
// INSTAGRAM PUBLISHING
// ---------------------------------------------------------------------------

export async function publishToInstagram(
    caption: string,
    imageUrl?: string | null
): Promise<{ id: string }> {
    await requireEnv("instagram");

    if (!imageUrl) {
        throw new Error(
            "Instagram publishing requires a media_url (public image URL)"
        );
    }

    const container = await graphPost(
        `/${IG_BUSINESS_ID}/media`,
        {
            image_url: imageUrl,
            caption,
        }
    );

    const creationId: string | undefined = container.id;

    if (!creationId) {
        throw new Error(
            "Instagram media container creation returned no id"
        );
    }

    const published = await graphPost(
        `/${IG_BUSINESS_ID}/media_publish`,
        {
            creation_id: creationId,
        }
    );

    return {
        id: published.id,
    };
}

// ---------------------------------------------------------------------------
// FACEBOOK DATA INTERFACE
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

        metrics: {
            likes: number;
            comments: number;
            shares: number;
        };
    }>;
}

// ---------------------------------------------------------------------------
// INSTAGRAM DATA INTERFACE
// ---------------------------------------------------------------------------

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

        metrics: {
            likes: number;
            comments: number;
        };
    }>;
}

// ---------------------------------------------------------------------------
// META OVERVIEW INTERFACE
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// SAFE GRAPH GET
// ---------------------------------------------------------------------------

async function tryGraphGet(path: string): Promise<any[]> {
    try {
        const data = await graphGet(path);
        return data.data || [];
    } catch (error) {
        console.error("Meta Graph request failed:", error);
        return [];
    }
}

// ---------------------------------------------------------------------------
// SUM INSIGHTS METRIC
// ---------------------------------------------------------------------------

function sumMetric(
    insights: any[],
    name: string
): number {
    const metric = insights.find(
        (item) => item.name === name
    );

    return (metric?.values || []).reduce(
        (acc: number, value: any) =>
            acc + (Number(value.value) || 0),
        0
    );
}

// ---------------------------------------------------------------------------
// FACEBOOK PAGE DATA
// ---------------------------------------------------------------------------

export async function fetchFacebookPageData(): Promise<FacebookPageData> {
    await requireEnv("page");

    const page = await graphGet(
        `/${PAGE_ID}?fields=name,followers_count`
    );

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const insights = await tryGraphGet(
        `/${PAGE_ID}/insights?metric=page_post_engagements,page_impressions,page_impressions_unique&period=day&since=${since}&until=${until}`
    );

    const postsData = await tryGraphGet(
        `/${PAGE_ID}/posts?fields=id,message,created_time,shares,likes.summary(true),comments.summary(true)&limit=10`
    );

    return {
        name: page.name || "",

        followers: Number(
            page.followers_count ?? 0
        ),

        engagement: sumMetric(
            insights,
            "page_post_engagements"
        ),

        impressions: sumMetric(
            insights,
            "page_impressions"
        ),

        reach: sumMetric(
            insights,
            "page_impressions_unique"
        ),

        posts: postsData.map((post: any) => ({
            id: post.id,
            content: post.message || "",
            createdTime: post.created_time,

            metrics: {
                likes: post.likes?.summary?.total_count ?? 0,
                comments: post.comments?.summary?.total_count ?? 0,
                shares: post.shares?.count ?? 0,
            },
        })),
    };
}

// ---------------------------------------------------------------------------
// INSTAGRAM ACCOUNT DATA
// ---------------------------------------------------------------------------

export async function fetchInstagramAccountData(): Promise<InstagramAccountData> {
    await requireEnv("instagram");

    const account = await graphGet(
        `/${IG_BUSINESS_ID}?fields=username,followers_count`
    );

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    // Impressions is deprecated on some accounts.
    // Retry without impressions when unavailable.

    let insights = await tryGraphGet(
        `/${IG_BUSINESS_ID}/insights?metric=reach,impressions,profile_views&period=day&since=${since}&until=${until}`
    );

    if (
        !insights.find(
            (item: any) => item.name === "impressions"
        )
    ) {
        insights = await tryGraphGet(
            `/${IG_BUSINESS_ID}/insights?metric=reach,profile_views&period=day&since=${since}&until=${until}`
        );
    }

    const mediaData = await tryGraphGet(
        `/${IG_BUSINESS_ID}/media?fields=id,caption,timestamp,like_count,comments_count&limit=10`
    );

    return {
        username: account.username || "",

        followers: Number(
            account.followers_count ?? 0
        ),

        reach: sumMetric(insights, "reach"),

        impressions: sumMetric(
            insights,
            "impressions"
        ),

        profileViews: sumMetric(
            insights,
            "profile_views"
        ),

        posts: mediaData.map((media: any) => ({
            id: media.id,
            content: media.caption || "",
            createdTime: media.timestamp,

            metrics: {
                likes: Number(media.like_count ?? 0),
                comments: Number(media.comments_count ?? 0),
            },
        })),
    };
}

// ---------------------------------------------------------------------------
// AGGREGATED META OVERVIEW
// ---------------------------------------------------------------------------

export async function fetchMetaOverview(): Promise<MetaOverview> {
    const [fb, ig] = await Promise.allSettled([
        fetchFacebookPageData(),
        fetchInstagramAccountData(),
    ]);

    const fbData =
        fb.status === "fulfilled" ? fb.value : null;

    const igData =
        ig.status === "fulfilled" ? ig.value : null;

    const followers =
        (fbData?.followers ?? 0) +
        (igData?.followers ?? 0);

    const reach =
        (fbData?.reach ?? 0) +
        (igData?.reach ?? 0);

    const impressions =
        (fbData?.impressions ?? 0) +
        (igData?.impressions ?? 0);

    const instagramEngagement = (
        igData?.posts || []
    ).reduce(
        (acc, post) =>
            acc +
            post.metrics.likes +
            post.metrics.comments,
        0
    );

    const engagement =
        (fbData?.engagement ?? 0) +
        instagramEngagement;

    const engagementRate =
        impressions > 0
            ? Math.round(
                (engagement / impressions) * 10000
            ) / 100
            : 0;

    const recent = [
        ...(fbData?.posts || []).map((post) => ({
            id: post.id,
            content: post.content,
            platform: "facebook" as const,
            createdTime: post.createdTime,
            metrics: post.metrics,
        })),

        ...(igData?.posts || []).map((post) => ({
            id: post.id,
            content: post.content,
            platform: "instagram" as const,
            createdTime: post.createdTime,
            metrics: post.metrics,
        })),
    ]
        .sort((a, b) =>
            (b.createdTime || "").localeCompare(
                a.createdTime || ""
            )
        )
        .slice(0, 10);

    return {
        kpis: {
            followers,
            reach,
            engagement,
            impressions,
            engagementRate,
        },

        facebook: fbData,
        instagram: igData,
        recent,

        fetchedAt: new Date().toISOString(),
    };
}

// ---------------------------------------------------------------------------
// PAGINATED GRAPH GET
// ---------------------------------------------------------------------------

async function graphGetAll(path: string): Promise<any[]> {
    await ensureMetaCredentials();

    const out: any[] = [];

    let url: string | null =
        `${GRAPH}${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(ACCESS_TOKEN)}`;

    while (url) {
        const res = await fetch(url);

        const data: any = await res.json().catch(
            () => ({})
        );

        if (!res.ok || data?.error) {
            throw new Error(
                data?.error?.message ||
                `Graph GET ${path} failed (${res.status})`
            );
        }

        out.push(...(data.data ?? []));

        url = data.paging?.next ?? null;
    }

    return out;
}

// ---------------------------------------------------------------------------
// META CONFIGURED STATUS
// ---------------------------------------------------------------------------

// Retained for existing callers.
// Use getMetaStatus() from metaCredentials.ts when you need
// the actual database-backed connection status.

export function metaConfigured() {
    return {
        facebook: Boolean(PAGE_ID && ACCESS_TOKEN),
        instagram: Boolean(IG_BUSINESS_ID && ACCESS_TOKEN),
    };
}

// ---------------------------------------------------------------------------
// META COMMENT INTERFACE
// ---------------------------------------------------------------------------

export interface MetaComment {
    id: string;
    author: string;
    message: string;
    createdTime: string;
    permalink?: string | null;
    parentId?: string | null;
}

// ---------------------------------------------------------------------------
// FACEBOOK COMMENTS
// ---------------------------------------------------------------------------

export async function fetchFacebookComments(
    postId: string
): Promise<MetaComment[]> {
    await requireEnv("page");

    const rows = await graphGetAll(
        `/${postId}/comments?fields=id,message,from,created_time,permalink_url,parent&limit=100`
    );

    return rows.map((comment: any) => ({
        id: comment.id,
        author: comment.from?.name || "Facebook user",
        message: comment.message || "",
        createdTime: comment.created_time,
        permalink: comment.permalink_url ?? null,
        parentId: comment.parent?.id ?? null,
    }));
}

// ---------------------------------------------------------------------------
// FACEBOOK COMMENT BY ID
// ---------------------------------------------------------------------------

export async function fetchFacebookCommentById(
    commentId: string
): Promise<MetaComment | null> {
    await requireEnv("page");

    try {
        const comment = await graphGet(
            `/${commentId}?fields=id,message,from,created_time,permalink_url,parent`
        );

        return {
            id: comment.id,
            author: comment.from?.name || "Facebook user",
            message: comment.message || "",
            createdTime: comment.created_time,
            permalink: comment.permalink_url ?? null,
            parentId: comment.parent?.id ?? null,
        };
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// INSTAGRAM COMMENTS
// ---------------------------------------------------------------------------

export async function fetchInstagramComments(
    mediaId: string
): Promise<MetaComment[]> {
    await requireEnv("instagram");

    const rows = await graphGetAll(
        `/${mediaId}/comments?fields=id,text,username,timestamp,replies{id,text,username,timestamp}&limit=100`
    );

    const out: MetaComment[] = [];

    for (const comment of rows) {
        out.push({
            id: comment.id,
            author: comment.username || "Instagram user",
            message: comment.text || "",
            createdTime: comment.timestamp,
        });

        for (const reply of comment.replies?.data ?? []) {
            out.push({
                id: reply.id,
                author: reply.username || "Instagram user",
                message: reply.text || "",
                createdTime: reply.timestamp,
                parentId: comment.id,
            });
        }
    }

    return out;
}

// ---------------------------------------------------------------------------
// INSTAGRAM COMMENT BY ID
// ---------------------------------------------------------------------------

export async function fetchInstagramCommentById(
    commentId: string
): Promise<MetaComment | null> {
    await requireEnv("instagram");

    try {
        const comment = await graphGet(
            `/${commentId}?fields=id,text,username,timestamp,media`
        );

        return {
            id: comment.id,
            author: comment.username || "Instagram user",
            message: comment.text || "",
            createdTime: comment.timestamp,
        };
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// REPLY TO FACEBOOK COMMENT
// ---------------------------------------------------------------------------

export async function replyToFacebookComment(
    commentId: string,
    message: string
): Promise<{ id: string }> {
    await requireEnv("page");

    const data = await graphPost(
        `/${commentId}/comments`,
        { message }
    );

    return {
        id: data.id as string,
    };
}

// ---------------------------------------------------------------------------
// REPLY TO INSTAGRAM COMMENT
// ---------------------------------------------------------------------------

export async function replyToInstagramComment(
    commentId: string,
    message: string
): Promise<{ id: string }> {
    await requireEnv("instagram");

    const data = await graphPost(
        `/${commentId}/replies`,
        { message }
    );

    return {
        id: data.id as string,
    };
}
