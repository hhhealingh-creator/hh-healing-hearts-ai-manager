
export interface ActiveMetaCredentials {
    connected: boolean;
    pageId: string | null;
    pageName: string | null;
    instagramBusinessId: string | null;
    instagramUsername: string | null;
    pageAccessToken: string | null;
    userAccessToken: string | null;
}

export async function getMetaCredentials(): Promise<ActiveMetaCredentials> {
    const pageId =
        process.env.FACEBOOK_PAGE_ID?.trim() || "";

    const pageAccessToken =
        process.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim() || "";

    const instagramBusinessId =
        process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID?.trim() || "";

    const facebookConfigured = Boolean(
        pageId && pageAccessToken
    );

    const instagramConfigured = Boolean(
        instagramBusinessId && pageAccessToken
    );

    return {
        connected:
            facebookConfigured || instagramConfigured,

        pageId: pageId || null,

        pageName:
            process.env.META_PAGE_NAME?.trim() || null,

        instagramBusinessId:
            instagramBusinessId || null,

        instagramUsername:
            process.env.INSTAGRAM_USERNAME?.trim() || null,

        pageAccessToken:
            pageAccessToken || null,

        // This integration uses the Page Access Token.
        // Never put a User Access Token in this field.
        userAccessToken: null,
    };
}

export async function getMetaStatus() {
    const credentials = await getMetaCredentials();

    const facebookConfigured = Boolean(
        credentials.pageId &&
        credentials.pageAccessToken
    );

    const instagramConfigured = Boolean(
        credentials.instagramBusinessId &&
        credentials.pageAccessToken
    );

    return {
        connected:
            facebookConfigured || instagramConfigured,

        facebook: {
            connected: facebookConfigured,
            configured: facebookConfigured,
            pageId:
                credentials.pageId || undefined,
            pageName:
                credentials.pageName || undefined,
        },

        instagram: {
            connected: instagramConfigured,
            configured: instagramConfigured,
            businessId:
                credentials.instagramBusinessId || undefined,
            username:
                credentials.instagramUsername || undefined,
        },
    };
}
