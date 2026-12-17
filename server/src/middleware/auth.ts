
import type {
    NextFunction,
    Request,
    Response,
} from "express";

import { supabaseAdmin } from "../lib/supabase.js";

/* ------------------------------------------------------------------ */
/* ROLE DEFINITIONS                                                    */
/* ------------------------------------------------------------------ */

export type Role = "admin" | "editor" | "viewer";

const VALID_ROLES: Role[] = [
    "admin",
    "editor",
    "viewer",
];

function isValidRole(role: unknown): role is Role {
    return (
        typeof role === "string" &&
        VALID_ROLES.includes(role as Role)
    );
}

/* ------------------------------------------------------------------ */
/* AUTHENTICATED USER                                                  */
/* ------------------------------------------------------------------ */

export interface AuthUser {
    id: string;
    email: string | null;
    role: Role;
    display_name: string | null;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthUser;
            accessToken?: string;
        }
    }
}

/* ------------------------------------------------------------------ */
/* TOKEN EXTRACTION                                                    */
/* ------------------------------------------------------------------ */

function extractBearer(req: Request): string | null {
    const authorization = req.header("authorization") || "";

    const match = authorization.match(/^Bearer\s+(.+)$/i);

    return match?.[1]?.trim() || null;
}

/* ------------------------------------------------------------------ */
/* AUTHENTICATION MIDDLEWARE                                           */
/* ------------------------------------------------------------------ */

export async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction
) {
    try {
        const token = extractBearer(req);

        if (!token) {
            return res.status(401).json({
                error: "Missing bearer token.",
            });
        }

        // Verify the access token with Supabase.
        const {
            data,
            error,
        } = await supabaseAdmin.auth.getUser(token);

        if (error || !data.user) {
            return res.status(401).json({
                error: "Invalid or expired authentication token.",
            });
        }

        // Retrieve the authoritative role from the profiles table.
        const {
            data: profile,
            error: profileError,
        } = await supabaseAdmin
            .from("profiles")
            .select("id,email,display_name,role")
            .eq("id", data.user.id)
            .maybeSingle();

        if (profileError) {
            console.error(
                "[AUTH PROFILE ERROR]",
                profileError.message
            );

            return res.status(500).json({
                error: "Unable to verify user permissions.",
            });
        }

        // Users without a profile receive Viewer access.
        // Invalid or unexpected roles also receive Viewer access.
        const role: Role = isValidRole(profile?.role)
            ? profile.role
            : "viewer";

        req.user = {
            id: data.user.id,
            email: data.user.email ?? null,
            role,
            display_name: profile?.display_name ?? null,
        };

        req.accessToken = token;

        return next();
    } catch (error) {
        console.error("[AUTHENTICATION ERROR]", error);

        return next(error);
    }
}

/* ------------------------------------------------------------------ */
/* ROLE AUTHORIZATION                                                  */
/* ------------------------------------------------------------------ */

export function requireRole(...roles: Role[]) {
    return (
        req: Request,
        res: Response,
        next: NextFunction
    ) => {
        if (!req.user) {
            return res.status(401).json({
                error: "Not authenticated.",
            });
        }

        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                error: "You do not have permission to perform this action.",
            });
        }

        return next();
    };
}

/* ------------------------------------------------------------------ */
/* ACTIVITY LOGGING                                                    */
/* ------------------------------------------------------------------ */

export async function logActivity(
    actor: string,
    role: string,
    action: string,
    target: string
) {
    try {
        const { error } = await supabaseAdmin
            .from("activity_log")
            .insert({
                actor,
                role,
                action,
                target,
            });

        if (error) {
            console.error(
                "[ACTIVITY LOG ERROR]",
                error.message
            );
        }
    } catch (error) {
        // Activity logging must not interrupt normal application work.
        console.error("[ACTIVITY LOG ERROR]", error);
    }
}
