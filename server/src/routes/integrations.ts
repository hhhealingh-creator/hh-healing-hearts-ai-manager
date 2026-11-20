import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { fetchFacebookPageInsights, fetchInstagramAccountInsights, metaStatus } from "../lib/meta.js";
import { aiEnabled } from "../lib/ai.js";

export const integrationsRouter = Router();

integrationsRouter.get("/status", requireAuth, (_req, res) => {
    res.json({
        meta: metaStatus(),
        ai: { configured: aiEnabled(), model: process.env.AI_MODEL || null },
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