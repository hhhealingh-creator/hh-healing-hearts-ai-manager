
import { Router } from "express";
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

integrationsRouter.get("/status", requireAuth, async (_req, res) => {
    try {
        const meta = await getMetaStatus();

        res.json({
            meta,
            ai: {
                configured: aiEnabled(),
                model: aiModel(),
            },
        });
    } catch (error: any) {
        res.status(500).json({
            error: error.message || "Could not load integration status.",
        });
    }
});

integrationsRouter.get(
    "/meta/insights",
    requireAuth,
    requireRole("admin", "editor"),
    async (_req, res) => {
        try {
            const meta = await getMetaStatus();

            if (!meta.connected) {
                return res.status(409).json({
                    error: "Connect your Meta accounts before requesting insights.",
                });
            }

            const [facebook, instagram] = await Promise.all([
                fetchFacebookPageInsights().catch((e: any) => ({
                    error: e.message,
                })),
                fetchInstagramAccountInsights().catch((e: any) => ({
                    error: e.message,
                })),
            ]);

            res.json({ facebook, instagram });
        } catch (error: any) {
            res.status(502).json({ error: error.message });
        }
    }
);

integrationsRouter.get(
    "/meta/followers",
    requireAuth,
    async (_req, res) => {
        try {
            const meta = await getMetaStatus();

            if (!meta.connected) {
                return res.status(409).json({
                    error: "Meta accounts are not connected.",
                });
            }

            const [facebook, instagram] = await Promise.all([
                fetchFacebookFollowers().catch((e: any) => ({
                    error: e.message,
                })),
                fetchInstagramFollowers().catch((e: any) => ({
                    error: e.message,
                })),
            ]);

            res.json({ facebook, instagram });
        } catch (error: any) {
            res.status(502).json({ error: error.message });
        }
    }
);
