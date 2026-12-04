
import { Router, Request, Response } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";

import {
    fetchFacebookPageInsights,
    fetchInstagramAccountInsights,
    fetchFacebookFollowers,
    fetchInstagramFollowers,
} from "../lib/meta.js";

import { getMetaStatus } from "../lib/metaCredentials.js";
import { aiEnabled, aiModel } from "../lib/ai.js";

export const integrationsRouter = Router();

// ---------------------------------------------------------------------------
// ERROR INFORMATION
// ---------------------------------------------------------------------------

interface MetaErrorInfo {
    message: string;
    status?: number;
    code?: number;
    subcode?: number;
    type?: string;
    fbtraceId?: string;
    endpoint?: string;
}

function getErrorInfo(error: any): MetaErrorInfo {
    return {
        message:
            error?.message ||
            error?.response?.data?.error?.message ||
            "An unexpected error occurred.",

        status:
            error?.status ??
            error?.response?.status,

        code:
            error?.code ??
            error?.response?.data?.error?.code,

        subcode:
            error?.subcode ??
            error?.response?.data?.error?.error_subcode,

        type:
            error?.type ??
            error?.response?.data?.error?.type,

        fbtraceId:
            error?.fbtraceId ??
            error?.response?.data?.error?.fbtrace_id,

        endpoint:
            error?.endpoint ??
            error?.config?.url,
    };
}

// ---------------------------------------------------------------------------
// ERROR LOGGING
// ---------------------------------------------------------------------------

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
    console.error("Full error:", error);

    console.error(
        "====================================================\n"
    );

    return details;
}

// ---------------------------------------------------------------------------
// PLATFORM FETCH HELPER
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
                message:
                    `${platform} is not configured. Check the backend environment variables.`,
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

            return res.status(500).json({
                success: false,
                error: getErrorInfo(error).message,
            });
        }
    }
);

// ---------------------------------------------------------------------------
// LIVE META INSIGHTS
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
                    error:
                        "Neither Facebook nor Instagram is configured. Check your backend environment variables.",
                });
            }

            const [facebook, instagram] =
                await Promise.all([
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

            console.log(
                "[META INSIGHTS] Result:",
                {
                    facebookSuccess: facebook.success,
                    instagramSuccess: instagram.success,
                }
            );

            const response = {
                success: successful,

                message: successful
                    ? "Meta insights request completed."
                    : "Unable to retrieve insights from Meta.",

                fetchedAt: new Date().toISOString(),

                facebook,
                instagram,

                diagnostics: {
                    facebook: facebook.error ?? null,
                    instagram: instagram.error ?? null,
                },
            };

            if (!successful) {
                return res.status(502).json({
                    ...response,
                    error:
                        "Unable to retrieve insights from Meta.",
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
                    error:
                        "Neither Facebook nor Instagram is configured.",
                });
            }

            const [facebook, instagram] =
                await Promise.all([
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

            const response = {
                success: successful,

                fetchedAt: new Date().toISOString(),

                facebook,
                instagram,

                diagnostics: {
                    facebook: facebook.error ?? null,
                    instagram: instagram.error ?? null,
                },
            };

            if (!successful) {
                return res.status(502).json({
                    ...response,
                    error:
                        "Unable to retrieve follower information.",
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
            });
        }
    }
);
