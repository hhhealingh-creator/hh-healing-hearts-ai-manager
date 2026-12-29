
import {
    createContext,
    useContext,
    useEffect,
    useState,
    ReactNode,
} from "react";

import { api, getToken, setToken } from "./api";

// Only two roles are supported in the application.
export type Role = "admin" | "editor";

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

/**
 * Normalize roles returned by the backend.
 * Only admin and editor are accepted.
 * Unknown or missing roles default to editor.
 */
function normalizeRole(role: unknown): Role {
    if (role === "admin" || role === "editor") {
        return role;
    }

    return "editor";
}

/**
 * Retrieve the authenticated user's details.
 */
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

    /**
     * Restore an existing authenticated session.
     */
    useEffect(() => {
        let active = true;

        async function restoreSession() {
            if (!getToken()) {
                if (active) {
                    setLoading(false);
                }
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

    /**
     * Login existing user.
     */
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

    /**
     * Register a new user.
     */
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
            // The backend/database determines the user's role.
            const currentUser = await fetchCurrentUser();
            setUser(currentUser);
        } catch (error) {
            setToken(null);
            setUser(null);
            throw error;
        }
    };

    /**
     * Logout user and clear local session.
     */
    const logout = async () => {
        try {
            await api.post("/auth/logout", {});
        } catch {
            // Clear the local session even if server logout fails.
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

/**
 * Access authentication context.
 */
export function useAuth() {
    const ctx = useContext(Ctx);

    if (!ctx) {
        throw new Error("useAuth must be used inside AuthProvider");
    }

    return ctx;
}
