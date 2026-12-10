// server/src/routes/media.ts
import express, { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { generateImageAndStore, imageGenEnabled } from "../lib/ai-image.js";

export const mediaRouter = Router();

const BUCKET = process.env.MEDIA_BUCKET || "media";
const MAX_BYTES = 8 * 1024 * 1024;

mediaRouter.get("/status", requireAuth, (_req, res) => {
    res.json({ enabled: imageGenEnabled() });
});

mediaRouter.get("/diagnose", requireAuth, async (_req, res) => {
    // ... (keep your existing diagnose logic) ...
    const result: any = {
        bucket: { name: BUCKET, exists: false, public: false },
        ai: { enabled: imageGenEnabled(), model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare" },
    };
    try {
        const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
        if (error) throw error;
        const bucket = buckets?.find((b) => b.name === BUCKET);
        if (bucket) {
            result.bucket.exists = true;
            result.bucket.public = bucket.public;
        }
    } catch (err: any) {
        result.bucket.error = err.message;
    }
    return res.json(result);
}); import { getMetaCredentials } from "./metaCredentials.js";

// ---------------------------------------------------------------------------
// GRAPH API CONFIGURATION
// ---------------------------------------------------------------------------

const GRAPH_API_VERSION =
    process.env.META_GRAPH_VERSION?.trim() || "v27.0";

const GRAPH = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

// ---------------------------------------------------------------------------
// TYPES
// ---------------------------------------------------------------------------

interface MetaRequestCredentials {
    accessToken: string;
    pageId: string;
    instagramBusinessId: string;
}

interface MetaGraphErrorResponse {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
    error_user_title?: string;
    error_user_msg?: string;
}

export class MetaGraphError extends Error {
    status: number;
    code?: number;
    subcode?: number;
    type?: string;
    fbtraceId?: string;
    userTitle?: string;
    userMessage?: string;
    endpoint: string;

    constructor(
        message: string,
        status: number,
        endpoint: string,
        details?: MetaGraphErrorResponse
    ) {
        super(message);
        this.name = "MetaGraphError";
        this.status = status;
        this.endpoint = endpoint;
        this.code = details?.code;
        this.subcode = details?.error_subcode;
        this.type = details?.type;
        this.fbtraceId = details?.fbtrace_id;
        this.userTitle = details?.error_user_title;
        this.userMessage = details?.error_user_msg;
    }
}

export interface FacebookPageData {
    name: string;
    followers: number;
    views: number;
    reach: number | null;
    impressions: number | null;
    engagement: number | null;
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

export interface InstagramAccountData {
    username: string;
    followers: number;
    reach: number | null;
    impressions: number | null;
    profileViews: number | null;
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

export interface MetaOverview {
    kpis: {
        followers: number;
        views: number;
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

export interface MetaComment {
    id: string;
    author: string;
    message: string;
    createdTime: string;
    permalink?: string | null;
    parentId?: string | null;
}

// ---------------------------------------------------------------------------
// ERROR HANDLING
// ---------------------------------------------------------------------------

function logMetaError(
    method: string,
    endpoint: string,
    error: unknown
): void {
    console.error("\n========== META GRAPH API ERROR ==========");
    console.error("Method:", method);
    console.error("Endpoint:", endpoint);

    if (error instanceof MetaGraphError) {
        console.error("Message:", error.message);
        console.error("HTTP Status:", error.status);
        console.error("Meta Error Code:", error.code);
        console.error("Meta Error Subcode:", error.subcode);
        console.error("Meta Error Type:", error.type);
        console.error("Meta User Title:", error.userTitle);
        console.error("Meta User Message:", error.userMessage);
        console.error("Facebook Trace ID:", error.fbtraceId);
    } else {
        console.error(
            "Message:",
            error instanceof Error ? error.message : error
        );
    }

    console.error("==========================================\n");
}

async function parseGraphResponse(
    response: Response,
    endpoint: string,
    method: string
): Promise<any> {
    const raw = await response.text();

    let data: any = {};

    try {
        data = raw ? JSON.parse(raw) : {};
    } catch {
        data = { rawResponse: raw };
    }

    if (!response.ok || data?.error) {
        const details: MetaGraphErrorResponse =
            data?.error || {};

        const error = new MetaGraphError(
            details.message ||
            `Meta Graph ${method} request failed (${response.status}).`,
            response.status,
            endpoint,
            details
        );

        logMetaError(method, endpoint, error);
        throw error;
    }

    return data;
}

// ---------------------------------------------------------------------------
// LOAD CREDENTIALS FROM BACKEND ENVIRONMENT
// ---------------------------------------------------------------------------

async function loadCredentials(): Promise<MetaRequestCredentials> {
    const credentials = await getMetaCredentials();

    if (!credentials.pageAccessToken) {
        throw new Error(
            "Meta Page Access Token is missing. Configure FACEBOOK_PAGE_ACCESS_TOKEN in the backend environment."
        );
    }

    return {
        accessToken: credentials.pageAccessToken,
        pageId: credentials.pageId || "",
        instagramBusinessId:
            credentials.instagramBusinessId || "",
    };
}

// ---------------------------------------------------------------------------
// VALIDATE PLATFORM CONFIGURATION
// ---------------------------------------------------------------------------

async function requireEnv(
    platform: "page" | "instagram"
): Promise<MetaRequestCredentials> {
    const credentials = await loadCredentials();

    if (platform === "page" && !credentials.pageId) {
        throw new Error(
            "Facebook Page ID is missing. Configure FACEBOOK_PAGE_ID."
        );
    }

    if (
        platform === "instagram" &&
        !credentials.instagramBusinessId
    ) {
        throw new Error(
            "Instagram Business Account ID is missing. Configure INSTAGRAM_BUSINESS_ACCOUNT_ID."
        );
    }

    return credentials;
}

// ---------------------------------------------------------------------------
// GRAPH API GET
// ---------------------------------------------------------------------------

async function graphGet(
    path: string,
    credentials?: MetaRequestCredentials
): Promise<any> {
    const active = credentials || await loadCredentials();
    const url = `${GRAPH}${path}`;

    try {
        const response = await fetch(url, {
            method: "GET",
            headers: {
                Authorization: `Bearer ${active.accessToken}`,
                Accept: "application/json",
            },
        });

        return await parseGraphResponse(response, path, "GET");
    } catch (error) {
        if (!(error instanceof MetaGraphError)) {
            logMetaError("GET", path, error);
        }

        throw error;
    }
}

// ---------------------------------------------------------------------------
// GRAPH API POST
// ---------------------------------------------------------------------------

async function graphPost(
    path: string,
    body: Record<string, unknown>,
    credentials?: MetaRequestCredentials
): Promise<any> {
    const active = credentials || await loadCredentials();
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(body)) {
        if (value !== undefined && value !== null) {
            params.set(key, String(value));
        }
    }

    try {
        const response = await fetch(`${GRAPH}${path}`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${active.accessToken}`,
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: params.toString(),
        });

        return await parseGraphResponse(response, path, "POST");
    } catch (error) {
        if (!(error instanceof MetaGraphError)) {
            logMetaError("POST", path, error);
        }

        throw error;
    }
}

// ---------------------------------------------------------------------------
// CONFIGURATION STATUS
// ---------------------------------------------------------------------------

export function metaStatus() {
    const pageId =
        process.env.FACEBOOK_PAGE_ID?.trim() || "";

    const accessToken =
        process.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim() || "";

    const instagramBusinessId =
        process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID?.trim() || "";

    const facebookConfigured = Boolean(pageId && accessToken);

    const instagramConfigured = Boolean(
        instagramBusinessId && accessToken
    );

    return {
        connected: facebookConfigured || instagramConfigured,

        facebook: {
            connected: facebookConfigured,
            configured: facebookConfigured,
            pageId: pageId || undefined,
        },

        instagram: {
            connected: instagramConfigured,
            configured: instagramConfigured,
            businessId: instagramBusinessId || undefined,
        },
    };
}

export function metaConfigured() {
    const status = metaStatus();

    return {
        facebook: status.facebook.configured,
        instagram: status.instagram.configured,
    };
}

// ---------------------------------------------------------------------------
// RAW FACEBOOK INSIGHTS
// ---------------------------------------------------------------------------

export async function fetchFacebookPageInsights(): Promise<unknown> {
    const credentials = await requireEnv("page");

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const data = await graphGet(
        `/${credentials.pageId}/insights?metric=page_media_view&period=day&since=${since}&until=${until}`,
        credentials
    );

    return data.data ?? [];
}

// ---------------------------------------------------------------------------
// RAW INSTAGRAM INSIGHTS
// ---------------------------------------------------------------------------

export async function fetchInstagramAccountInsights(): Promise<unknown> {
    const credentials = await requireEnv("instagram");

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const reachData = await graphGet(
        `/${credentials.instagramBusinessId}/insights?metric=reach&period=day&since=${since}&until=${until}`,
        credentials
    );

    const profileViewsData = await graphGet(
        `/${credentials.instagramBusinessId}/insights?metric=profile_views&metric_type=total_value&period=day&since=${since}&until=${until}`,
        credentials
    );

    return [
        ...(reachData.data ?? []),
        ...(profileViewsData.data ?? []),
    ];
}

// ---------------------------------------------------------------------------
// FACEBOOK FOLLOWERS
// ---------------------------------------------------------------------------

export async function fetchFacebookFollowers(): Promise<number> {
    const credentials = await requireEnv("page");

    const data = await graphGet(
        `/${credentials.pageId}?fields=followers_count`,
        credentials
    );

    return Number(data.followers_count ?? 0);
}

// ---------------------------------------------------------------------------
// INSTAGRAM FOLLOWERS
// ---------------------------------------------------------------------------

export async function fetchInstagramFollowers(): Promise<number> {
    const credentials = await requireEnv("instagram");

    const data = await graphGet(
        `/${credentials.instagramBusinessId}?fields=followers_count`,
        credentials
    );

    return Number(data.followers_count ?? 0);
}

// ---------------------------------------------------------------------------
// FACEBOOK PUBLISHING
// ---------------------------------------------------------------------------

export async function publishToFacebook(
    message: string,
    imageUrl?: string | null
): Promise<{ id: string }> {
    const credentials = await requireEnv("page");

    if (imageUrl) {
        const data = await graphPost(
            `/${credentials.pageId}/photos`,
            { url: imageUrl, caption: message },
            credentials
        );

        if (!data.id) {
            throw new Error(
                "Facebook did not return a photo post ID."
            );
        }

        return { id: data.id };
    }

    const data = await graphPost(
        `/${credentials.pageId}/feed`,
        { message },
        credentials
    );

    if (!data.id) {
        throw new Error(
            "Facebook did not return a published post ID."
        );
    }

    return { id: data.id };
}

// ---------------------------------------------------------------------------
// INSTAGRAM PUBLISHING
// ---------------------------------------------------------------------------

export async function publishToInstagram(
    caption: string,
    imageUrl?: string | null
): Promise<{ id: string }> {
    const credentials = await requireEnv("instagram");

    if (!imageUrl) {
        throw new Error(
            "Instagram publishing requires a publicly accessible image URL."
        );
    }

    const container = await graphPost(
        `/${credentials.instagramBusinessId}/media`,
        {
            image_url: imageUrl,
            caption,
        },
        credentials
    );

    const creationId: string | undefined = container.id;

    if (!creationId) {
        throw new Error(
            "Instagram media container creation returned no ID."
        );
    }

    const published = await graphPost(
        `/${credentials.instagramBusinessId}/media_publish`,
        { creation_id: creationId },
        credentials
    );

    if (!published.id) {
        throw new Error(
            "Instagram did not return a published media ID."
        );
    }

    return { id: published.id };
}

// ---------------------------------------------------------------------------
// OPTIONAL GRAPH GET
// ---------------------------------------------------------------------------

async function tryGraphGet(
    path: string,
    credentials: MetaRequestCredentials
): Promise<any[]> {
    try {
        const data = await graphGet(path, credentials);
        return data.data || [];
    } catch (error) {
        console.error(
            "[META OPTIONAL REQUEST FAILED]",
            path,
            error instanceof Error ? error.message : error
        );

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

function getMetricValue(
    insights: any[],
    name: string
): number | null {
    const metric = insights.find(
        (item) => item.name === name
    );

    if (!metric) {
        return null;
    }

    if (
        metric.total_value?.value !== undefined &&
        metric.total_value?.value !== null
    ) {
        return Number(metric.total_value.value) || 0;
    }

    if (Array.isArray(metric.values)) {
        return metric.values.reduce(
            (total: number, item: any) =>
                total + (Number(item.value) || 0),
            0
        );
    }

    return null;
}

// ---------------------------------------------------------------------------
// FACEBOOK PAGE DATA
// ---------------------------------------------------------------------------

export async function fetchFacebookPageData(): Promise<FacebookPageData> {
    const credentials = await requireEnv("page");

    const page = await graphGet(
        `/${credentials.pageId}?fields=name,followers_count`,
        credentials
    );

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const insightsData = await graphGet(
        `/${credentials.pageId}/insights?metric=page_media_view&period=day&since=${since}&until=${until}`,
        credentials
    );

    const insights = insightsData.data ?? [];

    const postsData = await tryGraphGet(
        `/${credentials.pageId}/posts?fields=id,message,created_time,shares,likes.summary(true),comments.summary(true)&limit=10`,
        credentials
    );

    return {
        name: page.name || "",
        followers: Number(page.followers_count ?? 0),
        views: sumMetric(insights, "page_media_view"),
        reach: null,
        impressions: null,
        engagement: null,

        posts: postsData.map((post: any) => ({
            id: post.id,
            content: post.message || "",
            createdTime: post.created_time || "",
            metrics: {
                likes: Number(
                    post.likes?.summary?.total_count ?? 0
                ),
                comments: Number(
                    post.comments?.summary?.total_count ?? 0
                ),
                shares: Number(post.shares?.count ?? 0),
            },
        })),
    };
}

// ---------------------------------------------------------------------------
// INSTAGRAM ACCOUNT DATA
// ---------------------------------------------------------------------------

export async function fetchInstagramAccountData(): Promise<InstagramAccountData> {
    const credentials = await requireEnv("instagram");

    const account = await graphGet(
        `/${credentials.instagramBusinessId}?fields=username,followers_count`,
        credentials
    );

    const since = Math.floor(
        (Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000
    );

    const until = Math.floor(Date.now() / 1000);

    const reachData = await graphGet(
        `/${credentials.instagramBusinessId}/insights?metric=reach&period=day&since=${since}&until=${until}`,
        credentials
    );

    const profileViewsData = await graphGet(
        `/${credentials.instagramBusinessId}/insights?metric=profile_views&metric_type=total_value&period=day&since=${since}&until=${until}`,
        credentials
    );

    const reachInsights = reachData.data ?? [];
    const profileViewsInsights = profileViewsData.data ?? [];

    const mediaData = await tryGraphGet(
        `/${credentials.instagramBusinessId}/media?fields=id,caption,timestamp,like_count,comments_count&limit=10`,
        credentials
    );

    return {
        username: account.username || "",
        followers: Number(account.followers_count ?? 0),
        reach: getMetricValue(reachInsights, "reach"),
        impressions: null,
        profileViews: getMetricValue(
            profileViewsInsights,
            "profile_views"
        ),

        posts: mediaData.map((media: any) => ({
            id: media.id,
            content: media.caption || "",
            createdTime: media.timestamp || "",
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

    if (!fbData && !igData) {
        const fbError =
            fb.status === "rejected" ? fb.reason : null;

        const igError =
            ig.status === "rejected" ? ig.reason : null;

        throw new Error(
            `Both Meta platforms failed. Facebook: ${fbError instanceof Error
                ? fbError.message
                : "Unavailable"
            }. Instagram: ${igError instanceof Error
                ? igError.message
                : "Unavailable"
            }.`
        );
    }

    const followers =
        (fbData?.followers ?? 0) + (igData?.followers ?? 0);

    const views = fbData?.views ?? 0;

    const reach =
        (fbData?.reach ?? 0) + (igData?.reach ?? 0);

    const impressions =
        (fbData?.impressions ?? 0) + (igData?.impressions ?? 0);

    const instagramEngagement = (igData?.posts || []).reduce(
        (acc, post) =>
            acc + post.metrics.likes + post.metrics.comments,
        0
    );

    const engagement =
        (fbData?.engagement ?? 0) + instagramEngagement;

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
            views,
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

async function graphGetAll(
    path: string,
    credentials: MetaRequestCredentials
): Promise<any[]> {
    const out: any[] = [];

    let url: string | null = `${GRAPH}${path}`;

    while (url) {
        const currentUrl: string = url;

        try {
            const response = await fetch(currentUrl, {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${credentials.accessToken}`,
                    Accept: "application/json",
                },
            });

            const data = await parseGraphResponse(
                response,
                path,
                "GET"
            );

            out.push(...(data.data ?? []));
            url = data.paging?.next ?? null;
        } catch (error) {
            if (!(error instanceof MetaGraphError)) {
                logMetaError("GET", path, error);
            }

            throw error;
        }
    }

    return out;
}

// ---------------------------------------------------------------------------
// FACEBOOK COMMENTS
// ---------------------------------------------------------------------------

export async function fetchFacebookComments(
    postId: string
): Promise<MetaComment[]> {
    const credentials = await requireEnv("page");

    const rows = await graphGetAll(
        `/${encodeURIComponent(postId)}/comments?fields=id,message,from,created_time,permalink_url,parent&limit=100`,
        credentials
    );

    return rows.map((comment: any) => ({
        id: comment.id,
        author: comment.from?.name || "Facebook user",
        message: comment.message || "",
        createdTime: comment.created_time || "",
        permalink: comment.permalink_url ?? null,
        parentId: comment.parent?.id ?? null,
    }));
}

export async function fetchFacebookCommentById(
    commentId: string
): Promise<MetaComment | null> {
    const credentials = await requireEnv("page");

    try {
        const comment = await graphGet(
            `/${encodeURIComponent(commentId)}?fields=id,message,from,created_time,permalink_url,parent`,
            credentials
        );

        return {
            id: comment.id,
            author: comment.from?.name || "Facebook user",
            message: comment.message || "",
            createdTime: comment.created_time || "",
            permalink: comment.permalink_url ?? null,
            parentId: comment.parent?.id ?? null,
        };
    } catch (error) {
        console.error(
            "Could not fetch Facebook comment:",
            error
        );
        return null;
    }
}

// ---------------------------------------------------------------------------
// INSTAGRAM COMMENTS
// ---------------------------------------------------------------------------

export async function fetchInstagramComments(
    mediaId: string
): Promise<MetaComment[]> {
    const credentials = await requireEnv("instagram");

    const rows = await graphGetAll(
        `/${encodeURIComponent(mediaId)}/comments?fields=id,text,username,timestamp,replies{id,text,username,timestamp}&limit=100`,
        credentials
    );

    const out: MetaComment[] = [];

    for (const comment of rows) {
        out.push({
            id: comment.id,
            author: comment.username || "Instagram user",
            message: comment.text || "",
            createdTime: comment.timestamp || "",
        });

        for (const reply of comment.replies?.data ?? []) {
            out.push({
                id: reply.id,
                author: reply.username || "Instagram user",
                message: reply.text || "",
                createdTime: reply.timestamp || "",
                parentId: comment.id,
            });
        }
    }

    return out;
}

export async function fetchInstagramCommentById(
    commentId: string
): Promise<MetaComment | null> {
    const credentials = await requireEnv("instagram");

    try {
        const comment = await graphGet(
            `/${encodeURIComponent(commentId)}?fields=id,text,username,timestamp,media`,
            credentials
        );

        return {
            id: comment.id,
            author: comment.username || "Instagram user",
            message: comment.text || "",
            createdTime: comment.timestamp || "",
        };
    } catch (error) {
        console.error(
            "Could not fetch Instagram comment:",
            error
        );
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
    const credentials = await requireEnv("page");

    const data = await graphPost(
        `/${encodeURIComponent(commentId)}/comments`,
        { message },
        credentials
    );

    if (!data.id) {
        throw new Error(
            "Facebook did not return a comment reply ID."
        );
    }

    return { id: data.id as string };
}

// ---------------------------------------------------------------------------
// REPLY TO INSTAGRAM COMMENT
// ---------------------------------------------------------------------------

export async function replyToInstagramComment(
    commentId: string,
    message: string
): Promise<{ id: string }> {
    const credentials = await requireEnv("instagram");

    const data = await graphPost(
        `/${encodeURIComponent(commentId)}/replies`,
        { message },
        credentials
    );

    if (!data.id) {
        throw new Error(
            "Instagram did not return a comment reply ID."
        );
    }

    return { id: data.id as string };
}

mediaRouter.post(
    "/upload",
    requireAuth,
    requireRole("admin", "editor"),
    express.raw({ type: "image/*", limit: MAX_BYTES }),
    async (req, res) => {
        // ... (keep your existing upload logic) ...
        const buffer = req.body as Buffer;
        if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
            return res.status(400).json({ error: "No image data received." });
        }
        const mimeType = (req.headers["content-type"] || "image/png").toString().split(";")[0].trim() || "image/png";
        const ext = (mimeType.split("/")[1] || "png").replace("jpeg", "jpg");
        const key = `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;

        const { error } = await supabaseAdmin.storage.from(BUCKET).upload(key, buffer, {
            contentType: mimeType, upsert: false, cacheControl: "31536000",
        });
        if (error) return res.status(500).json({ error: error.message });
        const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);
        return res.json({ url: data.publicUrl });
    }
);

mediaRouter.post(
    "/generate",
    requireAuth,
    requireRole("admin", "editor"),
    async (req, res) => {
        const {
            prompt,
            kind = "photo",
            size,
        }: {
            prompt?: string;
            kind?: "photo" | "flyer";
            size?: "1024x1024" | "1024x1536" | "1536x1024";
        } = req.body ?? {};

        if (!imageGenEnabled()) {
            return res.status(503).json({ error: "AI image generation is not configured." });
        }

        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
            return res.status(400).json({ error: "An image prompt is required." });
        }

        let finalPrompt = prompt.trim();
        let style: string;

        if (kind === "flyer") {
            finalPrompt =
                `Design a promotional social media flyer background for a nonprofit ` +
                `called Healing Hearts. Theme: ${prompt.trim()}. ` +
                `Layout: bold visual, modern and clean. ` +
                `IMPORTANT: Leave a large empty space at the top center for a logo to be placed later. ` +
                `Do NOT generate any text, words, or logos in the image.`;
            style = "professional marketing flyer background, vibrant colors, no text, no logos, blank space at top";
        } else {
            style = "professional photograph, natural lighting, high detail, no text";
        }

        try {
            const url = await generateImageAndStore({
                prompt: finalPrompt,
                style,
                size: size || "1024x1024",
                quality: "medium",
                addLogo: kind === "flyer", // <--- This tells the backend to paste the logo!
            });
            return res.json({ url });
        } catch (err: any) {
            console.error("[MEDIA GENERATE ERROR]", err);
            return res.status(500).json({ error: err?.message || "Image generation failed." });
        }
    }
);