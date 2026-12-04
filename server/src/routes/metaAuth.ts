
import { Router } from "express";
import crypto from "node:crypto";
import { pgPool } from "../lib/supabase.js";
import {
    encryptMetaToken,
    decryptMetaToken,
} from "../lib/metaVault.js";
import {
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

export const metaAuthRouter = Router();

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

const APP_ID = process.env.META_APP_ID || "";
const APP_SECRET = process.env.META_APP_SECRET || "";
const CONFIG_ID = process.env.META_CONFIG_ID || "";
const REDIRECT_URI = process.env.META_REDIRECT_URI || "";
const FRONTEND_URL = process.env.FRONTEND_URL || "";

function validateConfig() {
    const missing = [
        ["META_APP_ID", APP_ID],
        ["META_APP_SECRET", APP_SECRET],
        ["META_CONFIG_ID", CONFIG_ID],
        ["META_REDIRECT_URI", REDIRECT_URI],
        ["FRONTEND_URL", FRONTEND_URL],
    ].filter(([, value]) => !value).map(([name]) => name);

    if (missing.length) {
        throw new Error(`Missing Meta configuration: ${missing.join(", ")}`);
    }
}

function frontendRedirect(query: Record<string, string>) {
    const url = new URL("/integrations", FRONTEND_URL);

    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, value);
    }

    return url.toString();
}

async function graphRequest<T>(
    path: string,
    token: string
): Promise<T> {
    const url = new URL(`${GRAPH}${path}`);

    const response = await fetch(url, {
        headers: {
            Authorization: `Bearer ${token}`,
        },
    });

    const data: any = await response.json();

    if (!response.ok || data.error) {
        throw new Error(
            data.error?.message || `Meta API request failed (${response.status})`
        );
    }

    return data as T;
}

async function exchangeCode(code: string) {
    const url = new URL(`${GRAPH}/oauth/access_token`);

    url.searchParams.set("client_id", APP_ID);
    url.searchParams.set("client_secret", APP_SECRET);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("code", code);

    const response = await fetch(url);
    const data: any = await response.json();

    if (!response.ok || !data.access_token) {
        throw new Error(
            data.error?.message || "Meta authorization-code exchange failed."
        );
    }

    return data as {
        access_token: string;
        expires_in?: number;
    };
}

async function exchangeLongLivedToken(shortToken: string) {
    const url = new URL(`${GRAPH}/oauth/access_token`);

    url.searchParams.set("grant_type", "fb_exchange_token");
    url.searchParams.set("client_id", APP_ID);
    url.searchParams.set("client_secret", APP_SECRET);
    url.searchParams.set("fb_exchange_token", shortToken);

    const response = await fetch(url);
    const data: any = await response.json();

    if (!response.ok || !data.access_token) {
        throw new Error(
            data.error?.message || "Could not exchange for a long-lived token."
        );
    }

    return data as {
        access_token: string;
        expires_in?: number;
    };
}

/*
|--------------------------------------------------------------------------
| START OAUTH
|--------------------------------------------------------------------------
*/

metaAuthRouter.post(
    "/start",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            validateConfig();

            const state = crypto.randomBytes(32).toString("hex");
            const stateHash = crypto
                .createHash("sha256")
                .update(state)
                .digest("hex");

            await pgPool.query(
                `DELETE FROM public.meta_oauth_states
                 WHERE expires_at < NOW()`
            );

            await pgPool.query(
                `INSERT INTO public.meta_oauth_states
                 (state_hash, user_id, expires_at)
                 VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
                [stateHash, req.user!.id]
            );

            const url = new URL(
                `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`
            );

            url.searchParams.set("client_id", APP_ID);
            url.searchParams.set("redirect_uri", REDIRECT_URI);
            url.searchParams.set("config_id", CONFIG_ID);
            url.searchParams.set("response_type", "code");
            url.searchParams.set("state", state);

            res.json({ authorizationUrl: url.toString() });
        } catch (error: any) {
            res.status(500).json({
                error: error.message || "Could not start Meta authorization.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| OAUTH CALLBACK
|--------------------------------------------------------------------------
| Meta redirects here without a Supabase bearer token.
| The random one-use state identifies the initiating admin.
*/

metaAuthRouter.get("/callback", async (req, res) => {
    try {
        validateConfig();

        const code = String(req.query.code || "");
        const state = String(req.query.state || "");
        const oauthError = String(req.query.error_description || req.query.error || "");

        if (oauthError) {
            return res.redirect(
                frontendRedirect({ meta_oauth: "error", reason: oauthError })
            );
        }

        if (!code || !state || !/^[a-f0-9]{64}$/i.test(state)) {
            return res.redirect(
                frontendRedirect({
                    meta_oauth: "error",
                    reason: "Invalid authorization response.",
                })
            );
        }

        const stateHash = crypto
            .createHash("sha256")
            .update(state)
            .digest("hex");

        const consumed = await pgPool.query(
            `DELETE FROM public.meta_oauth_states
             WHERE state_hash = $1
               AND expires_at > NOW()
             RETURNING user_id`,
            [stateHash]
        );

        if (!consumed.rowCount) {
            return res.redirect(
                frontendRedirect({
                    meta_oauth: "error",
                    reason: "Authorization expired or state was already used. Please try again.",
                })
            );
        }

        const userId = consumed.rows[0].user_id;

        const initialToken = await exchangeCode(code);

        let userToken = initialToken.access_token;
        let expiresIn = initialToken.expires_in || 3600;

        // Exchange the short-lived user token for a long-lived user token.
        const longLived = await exchangeLongLivedToken(userToken);

        userToken = longLived.access_token;
        expiresIn = longLived.expires_in || expiresIn;

        const sessionId = crypto.randomUUID();

        const expiresAt = new Date(
            Date.now() + expiresIn * 1000
        );

        await pgPool.query(
            `INSERT INTO public.meta_oauth_sessions
             (id, user_id, user_access_token_encrypted, expires_at)
             VALUES ($1, $2, $3, $4)`,
            [
                sessionId,
                userId,
                encryptMetaToken(userToken),
                expiresAt,
            ]
        );

        return res.redirect(
            frontendRedirect({
                meta_oauth: "select_page",
                session: sessionId,
            })
        );
    } catch (error: any) {
        console.error("Meta OAuth callback error:", error.message);

        return res.redirect(
            frontendRedirect({
                meta_oauth: "error",
                reason: "Meta authorization failed. Check the backend logs and try again.",
            })
        );
    }
});

/*
|--------------------------------------------------------------------------
| LIST AVAILABLE FACEBOOK PAGES
|--------------------------------------------------------------------------
*/

metaAuthRouter.get(
    "/pages",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const sessionId = String(req.query.session || "");

            const result = await pgPool.query(
                `SELECT user_access_token_encrypted, expires_at
                 FROM public.meta_oauth_sessions
                 WHERE id = $1 AND user_id = $2
                   AND expires_at > NOW()`,
                [sessionId, req.user!.id]
            );

            if (!result.rowCount) {
                return res.status(404).json({
                    error: "Meta authorization session expired. Connect again.",
                });
            }

            const token = decryptMetaToken(
                result.rows[0].user_access_token_encrypted
            );

            const data = await graphRequest<{
                data: Array<{
                    id: string;
                    name: string;
                    tasks?: string[];
                    instagram_business_account?: {
                        id: string;
                        username?: string;
                    };
                }>;
            }>(
                "/me/accounts?fields=id,name,tasks,instagram_business_account{id,username}&limit=100",
                token
            );

            res.json({
                pages: (data.data || []).map((page) => ({
                    id: page.id,
                    name: page.name,
                    tasks: page.tasks || [],
                    instagram: page.instagram_business_account
                        ? {
                            id: page.instagram_business_account.id,
                            username: page.instagram_business_account.username || null,
                        }
                        : null,
                })),
            });
        } catch (error: any) {
            res.status(502).json({
                error: error.message || "Could not retrieve Facebook Pages.",
            });
        }
    }
);

/*
|--------------------------------------------------------------------------
| CONNECT SELECTED PAGE
|--------------------------------------------------------------------------
*/

metaAuthRouter.post(
    "/connect",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        const client = await pgPool.connect();

        try {
            const { sessionId, pageId } = req.body || {};

            if (
                typeof sessionId !== "string" ||
                typeof pageId !== "string" ||
                !sessionId ||
                !pageId
            ) {
                return res.status(400).json({
                    error: "A valid session ID and Facebook Page ID are required.",
                });
            }

            await client.query("BEGIN");

            const sessionResult = await client.query(
                `SELECT user_access_token_encrypted
                 FROM public.meta_oauth_sessions
                 WHERE id = $1 AND user_id = $2
                   AND expires_at > NOW()
                 FOR UPDATE`,
                [sessionId, req.user!.id]
            );

            if (!sessionResult.rowCount) {
                await client.query("ROLLBACK");
                return res.status(404).json({
                    error: "Meta session expired. Please reconnect.",
                });
            }

            const userToken = decryptMetaToken(
                sessionResult.rows[0].user_access_token_encrypted
            );

            const page = await graphRequest<{
                id: string;
                name: string;
                access_token: string;
                instagram_business_account?: {
                    id: string;
                    username?: string;
                };
            }>(
                `/${encodeURIComponent(pageId)}?fields=id,name,access_token,instagram_business_account{id,username}`,
                userToken
            );

            if (!page.access_token) {
                throw new Error(
                    "Meta did not return a Page access token. Check the Page permissions in your Login for Business configuration."
                );
            }

            const instagramId =
                page.instagram_business_account?.id || null;

            const instagramUsername =
                page.instagram_business_account?.username || null;

            await client.query(
                `INSERT INTO public.meta_connections (
                    id,
                    facebook_page_id,
                    facebook_page_name,
                    instagram_business_id,
                    instagram_username,
                    user_access_token_encrypted,
                    page_access_token_encrypted,
                    expires_at,
                    status,
                    connected_by,
                    connected_at,
                    updated_at,
                    last_verified_at,
                    last_error
                )
                VALUES (
                    1, $1, $2, $3, $4, $5, $6,
                    NULL, 'connected', $7, NOW(), NOW(), NOW(), NULL
                )
                ON CONFLICT (id) DO UPDATE SET
                    facebook_page_id = EXCLUDED.facebook_page_id,
                    facebook_page_name = EXCLUDED.facebook_page_name,
                    instagram_business_id = EXCLUDED.instagram_business_id,
                    instagram_username = EXCLUDED.instagram_username,
                    user_access_token_encrypted = EXCLUDED.user_access_token_encrypted,
                    page_access_token_encrypted = EXCLUDED.page_access_token_encrypted,
                    expires_at = NULL,
                    status = 'connected',
                    connected_by = EXCLUDED.connected_by,
                    connected_at = NOW(),
                    updated_at = NOW(),
                    last_verified_at = NOW(),
                    last_error = NULL`,
                [
                    page.id,
                    page.name,
                    instagramId,
                    instagramUsername,
                    encryptMetaToken(userToken),
                    encryptMetaToken(page.access_token),
                    req.user!.id,
                ]
            );

            // Update the existing accounts table used by the dashboard.
            await client.query(
                `INSERT INTO public.accounts
                 (id, platform, name, handle, status, external_id)
                 VALUES ($1, 'facebook', $2, $3, 'connected', $1)
                 ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name,
                    handle = EXCLUDED.handle,
                    status = 'connected',
                    external_id = EXCLUDED.external_id`,
                [page.id, page.name, page.name]
            );

            if (instagramId) {
                await client.query(
                    `INSERT INTO public.accounts
                     (id, platform, name, handle, status, external_id)
                     VALUES ($1, 'instagram', $2, $3, 'connected', $1)
                     ON CONFLICT (id) DO UPDATE SET
                        name = EXCLUDED.name,
                        handle = EXCLUDED.handle,
                        status = 'connected',
                        external_id = EXCLUDED.external_id`,
                    [
                        instagramId,
                        instagramUsername || page.name,
                        instagramUsername ? `@${instagramUsername}` : page.name,
                    ]
                );
            }

            await client.query(
                `DELETE FROM public.meta_oauth_sessions
                 WHERE id = $1 AND user_id = $2`,
                [sessionId, req.user!.id]
            );

            await client.query("COMMIT");

            res.json({
                success: true,
                facebook: {
                    id: page.id,
                    name: page.name,
                    connected: true,
                },
                instagram: instagramId
                    ? {
                        id: instagramId,
                        username: instagramUsername,
                        connected: true,
                    }
                    : {
                        connected: false,
                        message: "No linked Instagram Business account was found for this Page.",
                    },
            });
        } catch (error: any) {
            await client.query("ROLLBACK");

            console.error("Meta Page connection error:", error.message);

            res.status(502).json({
                error: error.message || "Could not connect the selected Page.",
            });
        } finally {
            client.release();
        }
    }
);

/*
|--------------------------------------------------------------------------
| DISCONNECT META
|--------------------------------------------------------------------------
*/

metaAuthRouter.post(
    "/disconnect",
    requireAuth,
    requireRole("admin"),
    async (_req, res) => {
        const client = await pgPool.connect();

        try {
            await client.query("BEGIN");

            await client.query(
                `UPDATE public.meta_connections
                 SET status = 'disconnected',
                     user_access_token_encrypted = NULL,
                     page_access_token_encrypted = NULL,
                     updated_at = NOW(),
                     last_error = NULL
                 WHERE id = 1`
            );

            await client.query(
                `UPDATE public.accounts
                 SET status = 'disconnected'
                 WHERE platform IN ('facebook', 'instagram')`
            );

            await client.query("DELETE FROM public.meta_oauth_sessions");
            await client.query("DELETE FROM public.meta_oauth_states");

            await client.query("COMMIT");

            res.json({ success: true });
        } catch (error: any) {
            await client.query("ROLLBACK");
            res.status(500).json({ error: error.message });
        } finally {
            client.release();
        }
    }
);
