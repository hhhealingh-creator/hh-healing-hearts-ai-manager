export type ApiError = { error: string; details?: unknown };

const BASE = "/api";
const TOKEN_KEY = "hh.access_token";

export function getToken() { return localStorage.getItem(TOKEN_KEY); }
export function setToken(t: string | null) {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = getToken();
    const headers = new Headers(init.headers || {});
    if (!headers.has("content-type") && init.body) headers.set("content-type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);

    const res = await fetch(`${BASE}${path}`, { ...init, headers, credentials: "include" });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) setToken(null);
        const err: ApiError = {
            error: data?.error || `Request failed (${res.status})`,
            details: data?.details,
        };
        throw err;
    }
    return data as T;
}

async function upload<T = unknown>(path: string, form: FormData): Promise<T> {
    const token = getToken();
    if (!token) {
        // No point hitting the server — the upload route will always say "Invalid token".
        throw { error: "Not signed in — please sign in again." } as ApiError;
    }

    const headers = new Headers();
    headers.set("authorization", `Bearer ${token}`);
    // Do NOT set content-type — the browser adds the multipart boundary.

    // -------- Optional fallbacks (uncomment only if your backend needs them) --------
    // (a) Backend reads token from a form field:
    //     form.append("access_token", token);
    // (b) Backend reads token from the query string:
    //     path = `${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
    // --------------------------------------------------------------------------------

    const res = await fetch(`${BASE}${path}`, {
        method: "POST",
        headers,
        body: form,
        credentials: "include", // sends cookies too, for session-based upload auth
    });

    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }

    if (!res.ok) {
        // Token rejected → force a re-login on the next request.
        if (res.status === 401 || res.status === 403) setToken(null);
        const err: ApiError = {
            error: data?.error || data?.message || `Upload failed (${res.status})`,
            details: data?.details,
        };
        throw err;
    }
    return data as T;
}

export const api = {
    get: <T>(p: string) => request<T>(p),
    post: <T>(p: string, body: unknown) => request<T>(p, { method: "POST", body: JSON.stringify(body) }),
    patch: <T>(p: string, body: unknown) => request<T>(p, { method: "PATCH", body: JSON.stringify(body) }),
    del: <T>(p: string) => request<T>(p, { method: "DELETE" }),
    upload: <T = unknown>(p: string, form: FormData) => upload<T>(p, form),
};