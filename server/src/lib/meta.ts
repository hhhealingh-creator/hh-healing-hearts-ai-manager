
const GRAPH = process.env.META_GRAPH_VERSION || "v21.0";
const BASE = `https://graph.facebook.com/${GRAPH}`;

const APP_ID = process.env.META_APP_ID;
const APP_SECRET = process.env.META_APP_SECRET;
const REDIRECT_URI = process.env.META_REDIRECT_URI;
const LOGIN_CONFIG_ID = process.env.META_LOGIN_CONFIG_ID;

// --------------------------------------------------
// TYPES
// --------------------------------------------------

interface MetaErrorResponse {
    error?: {
        message?: string;
        code?: number;
        error_subcode?: number;
    };
}

interface MetaTokenData {
    is_valid?: boolean;
    app_id?: string;
    expires_at?: number;
    data_access_expires_at?: number;
    scopes?: string[];
}

interface MetaPage {
    id: string;
    name: string;
    access_token: string;
    instagram_business_account?: {
        id: string;
    };
}

interface MetaPagesResponse {
    data?: MetaPage[];
}

interface MetaTokenResponse {
    access_token: string;
    token_type?: string;
    expires_in?: number;
}

interface MetaStatus {
    connected: boolean;
    facebook: {
        connected: boolean;
        pageId?: string;
    };
    instagram: {
        connected: boolean;
        businessId?: string;
    };
}

// --------------------------------------------------
// META API ERROR
// --------------------------------------------------

export class MetaApiError extends Error {
    code: number | null;
    subcode: number | null;
    isTokenExpired: boolean;

    constructor(
        message: string,
        code: number | null = null,
        subcode: number | null = null
    ) {
        super(message);

        this.name = "MetaApiError";
        this.code = code;
        this.subcode = subcode;
        this.isTokenExpired = Number(code) === 190;
    }
}

// --------------------------------------------------
// META CONFIGURATION
// --------------------------------------------------

export function metaStatus(): MetaStatus {
    const facebookConfigured = Boolean(
        process.env.FACEBOOK_PAGE_ID &&
        process.env.FACEBOOK_PAGE_ACCESS_TOKEN
    );

    const instagramConfigured = Boolean(
        process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID &&
        process.env.FACEBOOK_PAGE_ACCESS_TOKEN
    );

    return {
        connected: facebookConfigured || instagramConfigured,

        facebook: {
            connected: facebookConfigured,
            pageId: process.env.FACEBOOK_PAGE_ID || undefined,
        },

        instagram: {
            connected: instagramConfigured,
            businessId:
                process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID || undefined,
        },
    };
}

// --------------------------------------------------
// GRAPH API REQUEST HANDLER
// --------------------------------------------------

async function graphRequest<T = any>(
    path: string,
    method: "GET" | "POST" = "GET",
    body: Record<string, string> = {},
    token: string | undefined = process.env.FACEBOOK_PAGE_ACCESS_TOKEN
): Promise<T> {
    if (!token) {
        throw new MetaApiError("Meta access token not configured");
    }

    const url = new URL(`${BASE}${path}`);

    const options: RequestInit = { method };

    if (method === "GET") {
        url.searchParams.set("access_token", token);
    } else {
        options.headers = {
            "content-type": "application/x-www-form-urlencoded",
        };

        options.body = new URLSearchParams({
            ...body,
            access_token: token,
        }).toString();
    }

    let response: Response;

    try {
        response = await fetch(url, options);
    } catch {
        throw new MetaApiError(
            "Unable to connect to Meta Graph API"
        );
    }

    let json: any;

    try {
        json = await response.json();
    } catch {
        throw new MetaApiError(
            "Invalid response from Meta Graph API"
        );
    }

    if (!response.ok || json.error) {
        const error = json.error || {};

        throw new MetaApiError(
            error.message || "Meta API request failed",
            error.code ?? null,
            error.error_subcode ?? null
        );
    }

    return json as T;
}

async function graphGet<T = any>(
    path: string,
    params: Record<string, string> = {},
    token?: string
): Promise<T> {
    const query = new URLSearchParams(params).toString();
    const fullPath = query ? `${path}?${query}` : path;

    return graphRequest<T>(fullPath, "GET", {}, token);
}

async function graphPost<T = any>(
    path: string,
    body: Record<string, string> = {},
    token?: string
): Promise<T> {
    return graphRequest<T>(path, "POST", body, token);
}

// --------------------------------------------------
// TOKEN VALIDATION
// --------------------------------------------------

export async function validateMetaToken(
    token: string
): Promise<MetaTokenData> {
    if (!APP_ID || !APP_SECRET) {
        throw new Error("Meta App ID or App Secret is missing");
    }

    if (!token) {
        throw new Error("Access token is required");
    }

    const appToken = `${APP_ID}|${APP_SECRET}`;

    const url = new URL(`${BASE}/debug_token`);

    url.searchParams.set("input_token", token);
    url.searchParams.set("access_token", appToken);

    const response = await fetch(url);
    const json = await response.json() as {
        data?: MetaTokenData;
        error?: MetaErrorResponse["error"];
    };

    if (!response.ok || json.error) {
        throw new MetaApiError(
            json.error?.message || "Token validation failed",
            json.error?.code ?? null,
            json.error?.error_subcode ?? null
        );
    }

    if (!json.data) {
        throw new MetaApiError("Meta returned no token information");
    }

    return json.data;
}

// --------------------------------------------------
// LONG-LIVED USER TOKEN EXCHANGE
// --------------------------------------------------

export async function exchangeLongLivedToken(
    shortLivedToken: string
): Promise<MetaTokenResponse> {
    if (!APP_ID || !APP_SECRET) {
        throw new Error("Meta App credentials are missing");
    }

    if (!shortLivedToken) {
        throw new Error("User access token is required");
    }

    const url = new URL(`${BASE}/oauth/access_token`);

    url.searchParams.set("grant_type", "fb_exchange_token");
    url.searchParams.set("client_id", APP_ID);
    url.searchParams.set("client_secret", APP_SECRET);
    url.searchParams.set("fb_exchange_token", shortLivedToken);

    const response = await fetch(url);
    const json = await response.json() as MetaTokenResponse & MetaErrorResponse;

    if (!response.ok || json.error) {
        throw new MetaApiError(
            json.error?.message || "Token exchange failed",
            json.error?.code ?? null,
            json.error?.error_subcode ?? null
        );
    }

    return json;
}

// --------------------------------------------------
// META OAUTH AUTHORIZATION URL
// --------------------------------------------------

export function getMetaAuthorizationUrl(state: string): string {
    if (!APP_ID || !REDIRECT_URI || !LOGIN_CONFIG_ID) {
        throw new Error("Meta OAuth configuration is incomplete");
    }

    if (!state) {
        throw new Error("OAuth state is required");
    }

    const url = new URL(
        `https://www.facebook.com/${GRAPH}/dialog/oauth`
    );

    url.searchParams.set("client_id", APP_ID);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("config_id", LOGIN_CONFIG_ID);

    return url.toString();
}

// --------------------------------------------------
// OAUTH AUTHORIZATION CODE EXCHANGE
// --------------------------------------------------

export async function exchangeAuthorizationCode(
    code: string
): Promise<MetaTokenResponse> {
    if (!APP_ID || !APP_SECRET || !REDIRECT_URI) {
        throw new Error("Meta OAuth configuration is incomplete");
    }

    if (!code) {
        throw new Error("Authorization code is missing");
    }

    const url = new URL(`${BASE}/oauth/access_token`);

    url.searchParams.set("client_id", APP_ID);
    url.searchParams.set("client_secret", APP_SECRET);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("code", code);

    const response = await fetch(url);
    const json = await response.json() as MetaTokenResponse & MetaErrorResponse;

    if (!response.ok || json.error) {
        throw new MetaApiError(
            json.error?.message || "Authorization exchange failed",
            json.error?.code ?? null,
            json.error?.error_subcode ?? null
        );
    }

    return json;
}

// --------------------------------------------------
// FACEBOOK PAGE DISCOVERY
// --------------------------------------------------

export async function getFacebookPages(
    userToken: string
): Promise<MetaPage[]> {
    if (!userToken) {
        throw new Error("User access token is required");
    }

    const result = await graphGet<MetaPagesResponse>(
        "/me/accounts",
        {
            fields: "id,name,access_token,instagram_business_account",
        },
        userToken
    );

    return result.data || [];
}

// --------------------------------------------------
// INSTAGRAM ACCOUNT DISCOVERY
// --------------------------------------------------

export async function getInstagramAccount(
    pageId: string,
    pageToken: string
): Promise<any> {
    if (!pageId || !pageToken) {
        throw new Error("Facebook Page ID and token are required");
    }

    return graphGet(
        `/${pageId}`,
        {
            fields: "id,name,instagram_business_account",
        },
        pageToken
    );
}

// --------------------------------------------------
// VERIFY FACEBOOK AND INSTAGRAM CONNECTIONS
// --------------------------------------------------

export async function verifyMetaStatus() {
    const configured = metaStatus();

    const result = {
        connected: false,

        facebook: {
            connected: false,
            pageId: process.env.FACEBOOK_PAGE_ID || undefined,
            error: null as string | null,
            tokenExpired: false,
        },

        instagram: {
            connected: false,
            businessId:
                process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID || undefined,
            error: null as string | null,
            tokenExpired: false,
        },
    };

    if (configured.facebook.connected) {
        try {
            await graphGet(
                `/${process.env.FACEBOOK_PAGE_ID}`,
                { fields: "id,name" }
            );

            result.facebook.connected = true;
        } catch (error: unknown) {
            const err = error as MetaApiError;

            result.facebook.error = err.message;
            result.facebook.tokenExpired =
                err.isTokenExpired === true;
        }
    } else {
        result.facebook.error =
            "Facebook credentials are not configured";
    }

    if (configured.instagram.connected) {
        try {
            await graphGet(
                `/${process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID}`,
                { fields: "id,username" }
            );

            result.instagram.connected = true;
        } catch (error: unknown) {
            const err = error as MetaApiError;

            result.instagram.error = err.message;
            result.instagram.tokenExpired =
                err.isTokenExpired === true;
        }
    } else {
        result.instagram.error =
            "Instagram credentials are not configured";
    }

    const hasFacebook = configured.facebook.connected;
    const hasInstagram = configured.instagram.connected;

    result.connected =
        (hasFacebook || hasInstagram) &&
        (!hasFacebook || result.facebook.connected) &&
        (!hasInstagram || result.instagram.connected);

    return result;
}

// --------------------------------------------------
// FACEBOOK PUBLISHING
// --------------------------------------------------

export async function publishToFacebook(
    message: string,
    link?: string
): Promise<any> {
    const pageId = process.env.FACEBOOK_PAGE_ID;

    if (!pageId) {
        throw new Error("FACEBOOK_PAGE_ID not configured");
    }

    if (!message) {
        throw new Error("Facebook post message is required");
    }

    const body: Record<string, string> = { message };

    if (link) {
        body.link = link;
    }

    return graphPost(`/${pageId}/feed`, body);
}

// --------------------------------------------------
// INSTAGRAM PUBLISHING
// --------------------------------------------------

export async function publishToInstagram(
    caption: string,
    imageUrl: string
): Promise<any> {
    const igId = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID;

    if (!igId) {
        throw new Error(
            "INSTAGRAM_BUSINESS_ACCOUNT_ID not configured"
        );
    }

    if (!imageUrl) {
        throw new Error("Instagram requires an image URL");
    }

    const container = await graphPost<{ id: string }>(
        `/${igId}/media`,
        {
            image_url: imageUrl,
            caption: caption || "",
        }
    );

    if (!container.id) {
        throw new Error("Instagram media container was not created");
    }

    return graphPost(`/${igId}/media_publish`, {
        creation_id: container.id,
    });
}

// --------------------------------------------------
// FACEBOOK INSIGHTS
// --------------------------------------------------

export async function fetchFacebookPageInsights(): Promise<any> {
    const pageId = process.env.FACEBOOK_PAGE_ID;

    if (!pageId) {
        throw new Error("FACEBOOK_PAGE_ID not configured");
    }

    return graphGet(`/${pageId}/insights`, {
        metric: "page_impressions,page_post_engagements,page_fans",
        period: "day",
    });
}

// --------------------------------------------------
// INSTAGRAM INSIGHTS
// --------------------------------------------------

export async function fetchInstagramAccountInsights(): Promise<any> {
    const igId = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID;

    if (!igId) {
        throw new Error(
            "INSTAGRAM_BUSINESS_ACCOUNT_ID not configured"
        );
    }

    return graphGet(`/${igId}/insights`, {
        metric: "impressions,reach,profile_views",
        period: "day",
    });
}
