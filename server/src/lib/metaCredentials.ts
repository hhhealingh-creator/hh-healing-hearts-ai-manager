// server/src/lib/metaCredentials.ts

export interface ActiveMetaCredentials {
    connected: boolean;
    pageId: string | null;
    pageName: string | null;
    instagramBusinessId: string | null;
    instagramUsername: string | null;
    pageAccessToken: string | null;
    userAccessToken: string | null;
}

function getEnv(name: string): string {
    return process.env[name]?.trim() || "";
}

/**
 * Loads the Meta credentials configured on the backend.
 *
 * FACEBOOK_PAGE_ACCESS_TOKEN must contain the Page Access Token
 * used for Facebook Page and connected Instagram Business API calls.
 *
 * Do not put a User Access Token in the Page Access Token field.
 */
export async function getMetaCredentials(): Promise<ActiveMetaCredentials> {
    const pageId = getEnv("FACEBOOK_PAGE_ID");
    const pageAccessToken = getEnv("FACEBOOK_PAGE_ACCESS_TOKEN");
    const instagramBusinessId = getEnv("INSTAGRAM_BUSINESS_ACCOUNT_ID");

    const facebookConfigured = Boolean(pageId && pageAccessToken);
    const instagramConfigured = Boolean(
        instagramBusinessId && pageAccessToken
    );

    return {
        connected: facebookConfigured || instagramConfigured,

        pageId: pageId || null,
        pageName: getEnv("META_PAGE_NAME") || null,

        instagramBusinessId: instagramBusinessId || null,
        instagramUsername: getEnv("INSTAGRAM_USERNAME") || null,

        pageAccessToken: pageAccessToken || null,

        // OAuth User Access Token is deliberately not used as a Page token.
        userAccessToken: getEnv("META_USER_ACCESS_TOKEN") || null,
    };
}

/**
 * Reports whether the required credentials are configured.
 *
 * Important: "configured" means the environment variables exist.
 * It does not prove that Meta has accepted the token or that it has
 * not expired. A real Graph API request is needed to verify that.
 */
export async function getMetaStatus() {
    const credentials = await getMetaCredentials();

    const facebookConfigured = Boolean(
        credentials.pageId && credentials.pageAccessToken
    );

    const instagramConfigured = Boolean(
        credentials.instagramBusinessId &&
        credentials.pageAccessToken
    );

    return {
        connected: facebookConfigured || instagramConfigured,

        // Token validity is verified when an API request is made.
        tokenStatus: "not_verified" as const,

        facebook: {
            connected: facebookConfigured,
            configured: facebookConfigured,
            pageId: credentials.pageId || undefined,
            pageName: credentials.pageName || undefined,
        },

        instagram: {
            connected: instagramConfigured,
            configured: instagramConfigured,
            businessId: credentials.instagramBusinessId || undefined,
            username: credentials.instagramUsername || undefined,
        },
    };
}