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

    const res = await fetch(`${BASE}${path}`, { ...init, headers });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
        const err: ApiError = { error: data?.error || `Request failed (${res.status})`, details: data?.details };
        throw err;
    }
    return data as T;
}

// Multipart upload — no content-type header, browser adds the boundary.
async function upload<T = unknown>(path: string, form: FormData): Promise<T> {
    const token = getToken();
    const headers = new Headers();
    if (token) headers.set("authorization", `Bearer ${token}`);

    const res = await fetch(`${BASE}${path}`, {
        method: "POST",
        headers,
        body: form,
    });

    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
        const err: ApiError = {
            error: (data as any)?.error || `Request failed (${res.status})`,
            details: (data as any)?.details,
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