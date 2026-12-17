
import {
    createContext,
    useContext,
    useEffect,
    useState,
    ReactNode,
} from "react";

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
    register: (
        email: string,
        password: string,
        displayName: string
    ) => Promise<void>;
    logout: () => Promise<void>;
}

interface AuthMeResponse {
    user: {
        id: string;
        email: string | null;
        role?: string | null;
        display_name?: string | null;
    };
}

const Ctx = createContext<AuthCtx | null>(null);

function normalizeRole(role: unknown): Role {
    if (role === "admin" || role === "editor" || role === "viewer") {
        return role;
    }

    // Unknown or missing roles never receive elevated permissions.
    return "viewer";
}

async function fetchCurrentUser(): Promise<AuthUser> {
    const response = await api.get<AuthMeResponse>("/auth/me");

    if (!response.user?.id) {
        throw new Error("Unable to verify your account.");
    }

    return {
        id: response.user.id,
        email: response.user.email ?? null,
        role: normalizeRole(response.user.role),
        display_name: response.user.display_name ?? null,
    };
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;

        async function restoreSession() {
            if (!getToken()) {
                if (active) setLoading(false);
                return;
            }

            try {
                const currentUser = await fetchCurrentUser();

                if (active) {
                    setUser(currentUser);
                }
            } catch {
                setToken(null);

                if (active) {
                    setUser(null);
                }
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        void restoreSession();

        return () => {
            active = false;
        };
    }, []);

    const login = async (email: string, password: string) => {
        const response = await api.post<{
            session: {
                access_token: string;
            };
        }>("/auth/login", {
            email,
            password,
        });

        if (!response.session?.access_token) {
            throw new Error("Login did not return a valid session.");
        }

        setToken(response.session.access_token);

        try {
            const currentUser = await fetchCurrentUser();
            setUser(currentUser);
        } catch (error) {
            setToken(null);
            setUser(null);
            throw error;
        }
    };

    const register = async (
        email: string,
        password: string,
        displayName: string
    ) => {
        const response = await api.post<{
            user: {
                id: string;
                email?: string;
            };
            session: {
                access_token: string;
            } | null;
        }>("/auth/register", {
            email,
            password,
            displayName,
        });

        if (!response.session?.access_token) {
            // If registration did not return a session, try normal login.
            await login(email, password);
            return;
        }

        setToken(response.session.access_token);

        try {
            // The database, not the browser, determines the user's role.
            const currentUser = await fetchCurrentUser();
            setUser(currentUser);
        } catch (error) {
            setToken(null);
            setUser(null);
            throw error;
        }
    };

    const logout = async () => {
        try {
            await api.post("/auth/logout", {});
        } catch {
            // Clear the local session even if the server logout request fails.
        }

        setToken(null);
        setUser(null);
    };

    return (
        <Ctx.Provider
            value={{
                user,
                loading,
                login,
                register,
                logout,
            }}
        >
            {children}
        </Ctx.Provider>
    );
}

export function useAuth() {
    const ctx = useContext(Ctx);

    if (!ctx) {
        throw new Error("useAuth must be used inside AuthProvider");
    }

    return ctx;
}
