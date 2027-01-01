import { Router } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase.js";
import { logActivity, requireAuth } from "../middleware/auth.js";

export const authRouter = Router();

const registerSchema = z.object({
    email: z.string().email(),
    password: z.string().min(8),
    displayName: z.string().min(1).max(80),
});

authRouter.post("/register", async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
    const { email, password, displayName } = parsed.data;

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { display_name: displayName },
    });
    if (error) return res.status(400).json({ error: error.message });

    // Trigger `handle_new_user` inserts into profiles with role='editor'.
    // Sign in to return a session token to the client.
    const { data: signIn, error: signInErr } = await supabaseAdmin.auth.signInWithPassword({
        email,
        password,
    });
    if (signInErr) return res.status(201).json({ user: data.user, session: null });

    await logActivity(displayName, "editor", "Registered account", "auth");
    return res.status(201).json({
        user: signIn.user,
        session: {
            access_token: signIn.session?.access_token,
            refresh_token: signIn.session?.refresh_token,
        },
    });
});

authRouter.post("/login", async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: "Email and password required" });

    const { data, error } = await supabaseAdmin.auth.signInWithPassword({ email, password });
    if (error || !data.session) return res.status(401).json({ error: error?.message || "Invalid credentials" });

    const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("id,email,display_name,role")
        .eq("id", data.user.id)
        .maybeSingle();

    await logActivity(
        profile?.display_name || email,
        profile?.role || "viewer",
        "Signed in",
        "auth"
    );

    return res.json({
        user: data.user,
        profile,
        session: {
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
        },
    });
});

authRouter.get("/me", requireAuth, async (req, res) => {
    res.json({ user: req.user });
});

authRouter.post("/logout", requireAuth, async (req, res) => {
    try {
        const token = req.accessToken!;

        const { error } = await supabaseAdmin.auth.admin.signOut(
            token,
            "local"
        );

        if (error) {
            console.error("[LOGOUT ERROR]", error.message);
        }

        return res.json({ ok: true });
    } catch (error) {
        console.error("[LOGOUT ERROR]", error);

        return res.status(500).json({
            error: "Unable to complete logout."
        });
    }
});