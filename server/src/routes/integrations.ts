// server/src/routes/integrations.ts

import { Router, Request, Response } from "express";

import {
    requireAuth,
    requireRole,
} from "../middleware/auth.js";

import {
    fetchFacebookPageInsights,
    fetchInstagramAccountInsights,
    fetchFacebookFollowers,
    fetchInstagramFollowers,
    fetchMetaOverview,
} from "../lib/meta.js";

import {
    getMetaStatus,
} from "../lib/metaCredentials.js";

import {
    aiEnabled,
    aiModel,
} from "../lib/ai.js";

export const integrationsRouter = Router();

// ---------------------------------------------------------------------------
// ERROR TYPES
// ---------------------------------------------------------------------------

interface MetaErrorInfo {
    message: string;
    status?: number;
    code?: number;
    subcode?: number;
    type?: string;
    fbtraceId?: string;
    endpoint?: string;
    reconnectRequired: boolean;
}

// ---------------------------------------------------------------------------
// ERROR HELPERS
// ---------------------------------------------------------------------------

function getErrorInfo(error: any): MetaErrorInfo {
    const message =
        error?.message ||
        error?.response?.data?.error?.message ||
        "An unexpected error occurred.";

    const code = Number(
        error?.code ??
        error?.response?.data?.error?.code
    );

    const subcode = Number(
        error?.subcode ??
        error?.response?.data?.error?.error_subcode
    );

    const reconnectRequired =
        code === 190 ||
        subcode === 463 ||
        /session has expired|access token.*expired|invalid access token|error validating access token/i.test(
            String(message)
        );

    return {
        message,

        status:
            error?.status ??
            error?.response?.status,

        code: Number.isFinite(code) && code !== 0
            ? code
            : undefined,

        subcode: Number.isFinite(subcode) && subcode !== 0
            ? subcode
            : undefined,

        type:
            error?.type ??
            error?.response?.data?.error?.type,

        fbtraceId:
            error?.fbtraceId ??
            error?.response?.data?.error?.fbtrace_id,

        endpoint:
            error?.endpoint ??
            error?.config?.url,

        reconnectRequired,
    };
}

function logMetaError(
    platform: string,
    error: any
): MetaErrorInfo {
    const details = getErrorInfo(error);

    console.error(
        `\n========== META ${platform.toUpperCase()} ERROR ==========`
    );

    console.error("Message:", details.message);
    console.error("HTTP Status:", details.status);
    console.error("Meta Error Code:", details.code);
    console.error("Meta Error Subcode:", details.subcode);
    console.error("Meta Error Type:", details.type);
    console.error("Facebook Trace ID:", details.fbtraceId);
    console.error("Endpoint:", details.endpoint);
    console.error("Reconnect Required:", details.reconnectRequired);

    console.error(
        "====================================================\n"
    );

    return details;
}

// ---------------------------------------------------------------------------
// PLATFORM RESULT
// ---------------------------------------------------------------------------

interface PlatformResult<T> {
    success: boolean;
    data?: T;
    error?: MetaErrorInfo;
}

async function fetchPlatformData<T>(
    platform: string,
    configured: boolean,
    fetcher: () => Promise<T>
): Promise<PlatformResult<T>> {
    if (!configured) {
        return {
            success: false,
            error: {
                message: `${platform} is not configured. Check the backend environment variables.`,
                reconnectRequired: false,
            },
        };
    }

    try {
        const data = await fetcher();

        return {
            success: true,
            data,
        };
    } catch (error: any) {
        const details = logMetaError(platform, error);

        return {
            success: false,
            error: details,
        };
    }
}

// ---------------------------------------------------------------------------
// INTEGRATION STATUS
// GET /api/integrations/status
// ---------------------------------------------------------------------------

integrationsRouter.get(
    "/status",
    requireAuth,
    requireRole("admin"),
    async (_req: Request, res: Response) => {
        try {
            const meta = await getMetaStatus();

            return res.json({
                success: true,

                meta,

                ai: {
                    configured: aiEnabled(),
                    model: aiModel(),
                },
            });
        } catch (error: any) {
            console.error(
                "[INTEGRATIONS STATUS ERROR]",
                error
            );

            const details = getErrorInfo(error);

            return res.status(500).json({
                success: false,
                error: details.message,
            });
        }
    }
);

// ---------------------------------------------------------------------------
// META OVERVIEW
// GET /api/integrations/meta/overview
//
// This is the missing endpoint that was returning 404.
// ---------------------------------------------------------------------------

integrationsRouter.get(
    "/meta/overview",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req: Request, res: Response) => {
        console.log(
            "\n[META OVERVIEW] Request received"
        );

        try {
            const meta = await getMetaStatus();

            if (
                !meta.facebook.configured &&
                !meta.instagram.configured
            ) {
                return res.status(409).json({
                    success: false,
                    error: "Neither Facebook nor Instagram is configured.",
                    reconnectRequired: true,
                });
            }

            const overview = await fetchMetaOverview();

            return res.json({
                success: true,
                message: "Meta overview retrieved successfully.",
                data: overview,
                fetchedAt: new Date().toISOString(),
                reconnectRequired: false,
            });
        } catch (error: any) {
            const details = logMetaError(
                "overview",
                error
            );

            return res.status(502).json({
                success: false,
                error: details.message,
                details,
                reconnectRequired: details.reconnectRequired,
            });
        }
    }
);

// ---------------------------------------------------------------------------
// META INSIGHTS
// GET /api/integrations/meta/insights
// ---------------------------------------------------------------------------

integrationsRouter.get(
    "/meta/insights",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req: Request, res: Response) => {
        console.log(
            "\n[META INSIGHTS] Request received"
        );

        try {
            const meta = await getMetaStatus();

            console.log(
                "[META INSIGHTS] Configuration status:",
                {
                    facebook: meta.facebook.configured,
                    instagram: meta.instagram.configured,
                }
            );

            if (
                !meta.facebook.configured &&
                !meta.instagram.configured
            ) {
                return res.status(409).json({
                    success: false,
                    error: "Neither Facebook nor Instagram is configured.",
                    reconnectRequired: true,
                });
            }

            const [facebook, instagram] = await Promise.all([
                fetchPlatformData(
                    "facebook",
                    meta.facebook.configured,
                    fetchFacebookPageInsights
                ),

                fetchPlatformData(
                    "instagram",
                    meta.instagram.configured,
                    fetchInstagramAccountInsights
                ),
            ]);

            const successful =
                facebook.success || instagram.success;

            const reconnectRequired =
                Boolean(
                    facebook.error?.reconnectRequired ||
                    instagram.error?.reconnectRequired
                );

            const response = {
                success: successful,

                message: successful
                    ? "Meta insights request completed."
                    : "Unable to retrieve insights from Meta.",

                fetchedAt: new Date().toISOString(),

                facebook,
                instagram,

                reconnectRequired,

                diagnostics: {
                    facebook: facebook.error ?? null,
                    instagram: instagram.error ?? null,
                },
            };

            if (!successful) {
                return res.status(502).json({
                    ...response,
                    error: "Unable to retrieve insights from Meta.",
                });
            }

            return res.json(response);
        } catch (error: any) {
            const details = logMetaError(
                "insights fatal",
                error
            );

            return res.status(502).json({
                success: false,
                error: details.message,
                details,
                reconnectRequired: details.reconnectRequired,
            });
        }
    }
);

// ---------------------------------------------------------------------------
// META FOLLOWERS
// GET /api/integrations/meta/followers
// ---------------------------------------------------------------------------

integrationsRouter.get(
    "/meta/followers",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req: Request, res: Response) => {
        console.log(
            "\n[META FOLLOWERS] Request received"
        );

        try {
            const meta = await getMetaStatus();

            console.log(
                "[META FOLLOWERS] Configuration status:",
                {
                    facebook: meta.facebook.configured,
                    instagram: meta.instagram.configured,
                }
            );

            if (
                !meta.facebook.configured &&
                !meta.instagram.configured
            ) {
                return res.status(409).json({
                    success: false,
                    error: "Neither Facebook nor Instagram is configured.",
                    reconnectRequired: true,
                });
            }

            const [facebook, instagram] = await Promise.all([
                fetchPlatformData(
                    "facebook",
                    meta.facebook.configured,
                    fetchFacebookFollowers
                ),

                fetchPlatformData(
                    "instagram",
                    meta.instagram.configured,
                    fetchInstagramFollowers
                ),
            ]);

            const successful =
                facebook.success || instagram.success;

            const reconnectRequired =
                Boolean(
                    facebook.error?.reconnectRequired ||
                    instagram.error?.reconnectRequired
                );

            const response = {
                success: successful,

                fetchedAt: new Date().toISOString(),

                facebook,
                instagram,

                reconnectRequired,

                diagnostics: {
                    facebook: facebook.error ?? null,
                    instagram: instagram.error ?? null,
                },
            };

            if (!successful) {
                return res.status(502).json({
                    ...response,
                    error: "Unable to retrieve follower information.",
                });
            }

            return res.json(response);
        } catch (error: any) {
            const details = logMetaError(
                "followers fatal",
                error
            );

            return res.status(502).json({
                success: false,
                error: details.message,
                details,
                reconnectRequired: details.reconnectRequired,
            });
        }
    }
);