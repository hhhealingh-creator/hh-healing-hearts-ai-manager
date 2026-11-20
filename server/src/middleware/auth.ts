import type { NextFunction, Request, Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

export type Role = "admin" | "editor" | "viewer";

export interface AuthUser {
    id: string;
    email: string | null;
    role: Role;
    display_name: string | null;
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            user?: AuthUser;
            accessToken?: string;
        }
    }
}

function extractBearer(req: Request) {
    const h = req.header("authorization") || "";
    const m = h.match(/^Bearer\s+(.+)$/i);
    return m?.[1] || null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
    try {
        const token = extractBearer(req);
        if (!token) return res.status(401).json({ error: "Missing bearer token" });

        const { data, error } = await supabaseAdmin.auth.getUser(token);
        if (error || !data.user) return res.status(401).json({ error: "Invalid token" });

        const { data: profile } = await supabaseAdmin
            .from("profiles")
            .select("id,email,display_name,role")
            .eq("id", data.user.id)
            .maybeSingle();

        const role = (profile?.role as Role) || "viewer";
        req.user = {
            id: data.user.id,
            email: data.user.email ?? null,
            role,
            display_name: profile?.display_name ?? null,
        };
        req.accessToken = token;
        next();
    } catch (err) {
        next(err);
    }
}

export function requireRole(...roles: Role[]) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.user) return res.status(401).json({ error: "Not authenticated" });
        if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Forbidden" });
        next();
    };
}

export async function logActivity(
    actor: string,
    role: string,
    action: string,
    target: string
) {
    try {
        await supabaseAdmin.from("activity_log").insert({ actor, role, action, target });
    } catch {
        /* non-fatal */
    }
}