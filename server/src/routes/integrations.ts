import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
    fetchFacebookPageInsights,
    fetchInstagramAccountInsights,
    metaStatus,
    fetchFacebookFollowers,
    fetchInstagramFollowers,
} from "../lib/meta.js";
import { aiEnabled, aiModel } from "../lib/ai.js";
import { imageGenEnabled } from "../lib/ai-image.js";

export const integrationsRouter = Router();

integrationsRouter.get("/status", requireAuth, (_req, res) => {
    res.json({
        meta: metaStatus(),
        ai: {
            configured: aiEnabled(),
            model: aiModel(),
            image_configured: imageGenEnabled(),
        },
    });
});

integrationsRouter.get("/meta/insights", requireAuth, requireRole("admin", "editor"), async (_req, res) => {
    try {
        const [fb, ig] = await Promise.all([
            fetchFacebookPageInsights().catch((e) => ({ error: e.message })),
            fetchInstagramAccountInsights().catch((e) => ({ error: e.message })),
        ]);
        res.json({ facebook: fb, instagram: ig });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});

integrationsRouter.get("/meta/followers", requireAuth, async (_req, res) => {
    try {
        const [facebook, instagram] = await Promise.all([
            fetchFacebookFollowers().catch((e) => ({ error: e.message })),
            fetchInstagramFollowers().catch((e) => ({ error: e.message })),
        ]);
        res.json({ facebook, instagram });
    } catch (e: any) {
        res.status(502).json({ error: e.message });
    }
});