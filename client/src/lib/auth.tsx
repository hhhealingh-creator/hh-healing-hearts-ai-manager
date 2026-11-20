import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { api, getToken, setToken } from "./api";

export type Role = "admin" | "editor" | "viewer";
export interface AuthUser {
    id: string;
    email: string | null;
    role: Role;
    display_name: string | null;
}

interface AuthCtx {
    user: AuthUser | null;
    loading: boolean;
    login: (email: string, password: string) => Promise<void>;
    register: (email: string, password: string, displayName: string) => Promise<void>;
    logout: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        (async () => {
            if (!getToken()) { setLoading(false); return; }
            try {
                const res = await api.get<{ user: AuthUser }>("/auth/me");
                setUser(res.user);
            } catch {
                setToken(null);
            } finally {
                setLoading(false);
            }
        })();
    }, []);

    const login = async (email: string, password: string) => {
        const res = await api.post<{
            user: any; profile: any; session: { access_token: string };
        }>("/auth/login", { email, password });
        setToken(res.session.access_token);
        setUser({
            id: res.user.id,
            email: res.user.email,
            role: (res.profile?.role as Role) ?? "viewer",
            display_name: res.profile?.display_name ?? res.user.email,
        });
    };

    const register = async (email: string, password: string, displayName: string) => {
        const res = await api.post<{ user: any; session: { access_token: string } | null }>(
            "/auth/register",
            { email, password, displayName }
        );
        if (res.session?.access_token) {
            setToken(res.session.access_token);
            setUser({
                id: res.user.id,
                email: res.user.email,
                role: "editor",
                display_name: displayName,
            });
        } else {
            await login(email, password);
        }
    };

    const logout = async () => {
        try { await api.post("/auth/logout", {}); } catch { }
        setToken(null);
        setUser(null);
    };

    return <Ctx.Provider value={{ user, loading, login, register, logout }}>{children}</Ctx.Provider>;
}

export function useAuth() {
    const ctx = useContext(Ctx);
    if (!ctx) throw new Error("useAuth outside AuthProvider");
    return ctx;
}