
import { pgPool } from "./supabase.js";
import { decryptMetaToken } from "./metaVault.js";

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
    const result = await pgPool.query(
        `SELECT
            facebook_page_id,
            facebook_page_name,
            instagram_business_id,
            instagram_username,
            page_access_token_encrypted,
            user_access_token_encrypted,
            status
         FROM public.meta_connections
         WHERE id = 1
         LIMIT 1`
    );

    const row = result.rows[0];

    if (!row || row.status !== "connected") {
        return {
            connected: false,
            pageId: null,
            pageName: null,
            instagramBusinessId: null,
            instagramUsername: null,
            pageAccessToken: null,
            userAccessToken: null,
        };
    }

    return {
        connected: true,
        pageId: row.facebook_page_id,
        pageName: row.facebook_page_name,
        instagramBusinessId: row.instagram_business_id,
        instagramUsername: row.instagram_username,
        pageAccessToken: row.page_access_token_encrypted
            ? decryptMetaToken(row.page_access_token_encrypted)
            : null,
        userAccessToken: row.user_access_token_encrypted
            ? decryptMetaToken(row.user_access_token_encrypted)
            : null,
    };
}

export async function getMetaStatus() {
    const credentials = await getMetaCredentials();

    return {
        connected:
            credentials.connected &&
            Boolean(credentials.pageId && credentials.pageAccessToken),

        facebook: {
            connected:
                credentials.connected &&
                Boolean(credentials.pageId && credentials.pageAccessToken),
            pageId: credentials.pageId || undefined,
            pageName: credentials.pageName || undefined,
        },

        instagram: {
            connected:
                credentials.connected &&
                Boolean(credentials.instagramBusinessId && credentials.pageAccessToken),
            businessId: credentials.instagramBusinessId || undefined,
            username: credentials.instagramUsername || undefined,
        },
    };
}
