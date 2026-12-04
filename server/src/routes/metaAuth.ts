
import { Router, Request, Response } from "express";
import {
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const metaAuthRouter = Router();

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v20.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

// ---------------------------------------------------------------------------
// ENVIRONMENT CREDENTIALS
// ---------------------------------------------------------------------------

interface MetaCredentials {
    appId: string;
    appSecret: string;
    pageId: string;
    pageAccessToken: string;
    instagramBusinessId: string;
}

function getMetaCredentials(): MetaCredentials {
    return {
        appId: process.env.META_APP_ID?.trim() || "",
        appSecret: process.env.META_APP_SECRET?.trim() || "",
        pageId: process.env.FACEBOOK_PAGE_ID?.trim() || "",
        pageAccessToken:
            process.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim() || "",
        instagramBusinessId:
            process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID?.trim() || "",
    };
}

// ---------------------------------------------------------------------------
// GRAPH API REQUEST
// ---------------------------------------------------------------------------

async function graphGet<T>(
    path: string,
    accessToken: string
): Promise<T> {
    const response = await fetch(`${GRAPH}${path}`, {
        method: "GET",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
        },
    });

    const data: any = await response.json().catch(() => ({}));

    if (!response.ok || data.error) {
        throw new Error(
            data.error?.message ||
            `Meta Graph API request failed (${response.status}).`
        );
    }

    return data as T;
}

// ---------------------------------------------------------------------------
// CONFIGURATION VALIDATION
// ---------------------------------------------------------------------------

function getMissingCredentials(): string[] {
    const credentials = getMetaCredentials();

    const required: Array<[string, string]> = [
        ["FACEBOOK_PAGE_ID", credentials.pageId],
        ["FACEBOOK_PAGE_ACCESS_TOKEN", credentials.pageAccessToken],
    ];

    return required
        .filter(([, value]) => !value)
        .map(([name]) => name);
}

// ---------------------------------------------------------------------------
// GET META CONNECTION STATUS
// GET /api/meta-auth/status
// ---------------------------------------------------------------------------

metaAuthRouter.get(
    "/status",
    requireAuth,
    async (_req: Request, res: Response) => {
        try {
            const credentials = getMetaCredentials();

            const missing = getMissingCredentials();

            const facebookConfigured = Boolean(
                credentials.pageId && credentials.pageAccessToken
            );

            const instagramConfigured = Boolean(
                credentials.instagramBusinessId &&
                credentials.pageAccessToken
            );

            res.json({
                configured: missing.length === 0,
                connected: facebookConfigured || instagramConfigured,

                facebook: {
                    configured: facebookConfigured,
                    pageId: credentials.pageId || null,
                },

                instagram: {
                    configured: instagramConfigured,
                    businessId:
                        credentials.instagramBusinessId || null,
                },

                missingCredentials: missing,

                graphVersion: GRAPH_VERSION,
            });
        } catch (error: any) {
            res.status(500).json({
                error: error.message || "Could not retrieve Meta status.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// VERIFY META CONNECTION
// GET /api/meta-auth/verify
// ---------------------------------------------------------------------------

metaAuthRouter.get(
    "/verify",
    requireAuth,
    requireRole("admin"),
    async (_req: Request, res: Response) => {
        try {
            const credentials = getMetaCredentials();

            const missing = getMissingCredentials();

            if (missing.length > 0) {
                return res.status(400).json({
                    success: false,
                    error: "Meta credentials are missing from the backend environment.",
                    missingCredentials: missing,
                });
            }

            // Verify Facebook Page access.
            const facebook = await graphGet<{
                id: string;
                name: string;
                followers_count?: number;
            }>(
                `/${encodeURIComponent(credentials.pageId)}?fields=id,name,followers_count`,
                credentials.pageAccessToken
            );

            let instagram: {
                id: string;
                username?: string;
                followers_count?: number;
            } | null = null;

            let instagramError: string | null = null;

            if (credentials.instagramBusinessId) {
                try {
                    instagram = await graphGet<{
                        id: string;
                        username?: string;
                        followers_count?: number;
                    }>(
                        `/${encodeURIComponent(credentials.instagramBusinessId)}?fields=id,username,followers_count`,
                        credentials.pageAccessToken
                    );
                } catch (error: any) {
                    instagramError =
                        error.message || "Instagram verification failed.";
                }
            }

            return res.json({
                success: true,
                facebook: {
                    connected: true,
                    id: facebook.id,
                    name: facebook.name,
                    followers: Number(facebook.followers_count ?? 0),
                },
                instagram: {
                    connected: Boolean(instagram),
                    id: instagram?.id || null,
                    username: instagram?.username || null,
                    followers: Number(instagram?.followers_count ?? 0),
                    error: instagramError,
                },
            });
        } catch (error: any) {
            console.error(
                "Meta verification failed:",
                error.message
            );

            return res.status(502).json({
                success: false,
                error: error.message || "Meta verification failed.",
            });
        }
    }
);

// ---------------------------------------------------------------------------
// DISCONNECT META
// POST /api/meta-auth/disconnect
//
// Environment credentials cannot be deleted by an API endpoint.
// This endpoint only reports that configuration must be removed
// from the backend environment by an authorized operator.
// ---------------------------------------------------------------------------

metaAuthRouter.post(
    "/disconnect",
    requireAuth,
    requireRole("admin"),
    async (_req: Request, res: Response) => {
        return res.status(409).json({
            success: false,
            error:
                "Meta credentials are managed through the backend .env file. Remove the Meta environment variables and restart the backend to disconnect.",
        });
    }
);
