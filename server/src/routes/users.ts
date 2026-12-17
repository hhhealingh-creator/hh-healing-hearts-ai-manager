
import { Router } from "express";
import { z } from "zod";

import { supabaseAdmin } from "../lib/supabase.js";
import {
    requireAuth,
    requireRole,
    logActivity,
} from "../middleware/auth.js";

export const usersRouter = Router();

// Only Admins can manage user accounts.
usersRouter.use(requireAuth, requireRole("admin"));

// ── Validation ────────────────────────────────────────────────────

const createUserSchema = z.object({
    email: z.string().trim().email().max(254),
    password: z.string().min(8).max(128),
    displayName: z.string().trim().min(1).max(80),
    role: z.enum(["admin", "editor"]),
});

// ── GET /api/users ────────────────────────────────────────────────
// Return registered users.

usersRouter.get("/", async (_req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from("profiles")
            .select("id,email,display_name,role,created_at")
            .order("created_at", {
                ascending: false,
            });

        if (error) {
            console.error(
                "[users] List error:",
                error.message
            );

            return res.status(500).json({
                error: "Unable to load users.",
            });
        }

        return res.json(data ?? []);
    } catch (error) {
        console.error(
            "[users] Unexpected list error:",
            error
        );

        return res.status(500).json({
            error: "An unexpected error occurred while loading users.",
        });
    }
});

// ── POST /api/users ───────────────────────────────────────────────
// Create an Admin or Editor account.

usersRouter.post("/", async (req, res) => {
    try {
        const parsed = createUserSchema.safeParse(req.body);

        if (!parsed.success) {
            return res.status(400).json({
                error: "Please provide valid user details.",
                details: parsed.error.flatten(),
            });
        }

        const email = parsed.data.email.toLowerCase();
        const {
            password,
            displayName,
            role,
        } = parsed.data;

        // Create the Supabase Auth account.
        const {
            data: created,
            error: createError,
        } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
                display_name: displayName,
            },
        });

        if (createError || !created.user) {
            console.error(
                "[users] Account creation error:",
                createError?.message
            );

            return res.status(400).json({
                error:
                    createError?.message ||
                    "Unable to create the user account.",
            });
        }

        const userId = created.user.id;

        /*
         * The database handle_new_user() trigger creates
         * a default Editor profile.
         *
         * The Admin-only backend then assigns the
         * requested Admin or Editor role.
         */

        const {
            data: profile,
            error: profileError,
        } = await supabaseAdmin
            .from("profiles")
            .update({
                email,
                display_name: displayName,
                role,
            })
            .eq("id", userId)
            .select(
                "id,email,display_name,role,created_at"
            )
            .single();

        if (profileError || !profile) {
            console.error(
                "[users] Profile assignment error:",
                profileError?.message
            );

            // Attempt to roll back the Auth account.
            const {
                error: rollbackError,
            } = await supabaseAdmin.auth.admin.deleteUser(
                userId
            );

            if (rollbackError) {
                console.error(
                    "[users] Rollback error:",
                    rollbackError.message
                );
            }

            return res.status(500).json({
                error:
                    "The user profile could not be created securely. Account creation was rolled back where possible.",
            });
        }

        // Record the account creation.
        await logActivity(
            req.user?.display_name ||
            req.user?.email ||
            "Admin",
            "admin",
            `Created ${role} account`,
            email
        );

        return res.status(201).json({
            message: `${role === "admin" ? "Admin" : "Editor"
                } account created successfully.`,
            user: profile,
        });
    } catch (error) {
        console.error(
            "[users] Unexpected creation error:",
            error
        );

        return res.status(500).json({
            error:
                "An unexpected error occurred while creating the account.",
        });
    }
});
