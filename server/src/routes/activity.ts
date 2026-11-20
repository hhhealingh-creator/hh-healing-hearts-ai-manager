import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth } from "../middleware/auth.js";

export const activityRouter = Router();

activityRouter.get("/", requireAuth, async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const { data, error } = await supabaseAdmin
        .from("activity_log").select("*").order("at", { ascending: false }).limit(limit);
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
});