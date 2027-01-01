
export type ApiError = {
    error: string;
    details?: unknown;
    status?: number;
};

const BASE = "/api";
const TOKEN_KEY = "hh.access_token";

export function getToken() {
    return localStorage.getItem(TOKEN_KEY);
}

export function setToken(t: string | null) {
    if (t) {
        localStorage.setItem(TOKEN_KEY, t);
    } else {
        localStorage.removeItem(TOKEN_KEY);
    }
}

// ---------------------------------------------------------------------------
// API REQUEST HANDLER
// ---------------------------------------------------------------------------

async function request<T>(
    path: string,
    init: RequestInit = {}
): Promise<T> {
    const token = getToken();

    const headers = new Headers(init.headers || {});

    const isFormData =
        typeof FormData !== "undefined" &&
        init.body instanceof FormData;

    const isBinary =
        typeof Blob !== "undefined" &&
        init.body instanceof Blob;

    // Only auto-set content-type for JSON bodies.
    // FormData and raw Blob/File bodies use their own content type.
    if (
        !headers.has("content-type") &&
        init.body &&
        !isFormData &&
        !isBinary
    ) {
        headers.set("content-type", "application/json");
    }

    headers.set("accept", "application/json");

    if (token) {
        headers.set("authorization", `Bearer ${token}`);
    }

    let res: Response;

    try {
        res = await fetch(`${BASE}${path}`, {
            ...init,
            headers,
        });
    } catch (error) {
        console.error("API NETWORK ERROR:", error);

        throw {
            error: "Unable to connect to the backend server.",
            details: error instanceof Error ? error.message : error,
            status: 0,
        } satisfies ApiError;
    }

    const responseText = await res.text();

    let data: any = null;

    if (responseText) {
        try {
            data = JSON.parse(responseText);
        } catch {
            data = { error: responseText };
        }
    }

    if (!res.ok) {
        const error: ApiError = {
            error:
                data?.error ||
                data?.message ||
                `Request failed (${res.status})`,
            details: data?.details ?? data?.meta ?? data,
            status: res.status,
        };

        console.error("API REQUEST FAILED:", {
            path,
            method: init.method || "GET",
            status: res.status,
            statusText: res.statusText,
            response: data,
        });

        throw error;
    }

    return data as T;
}

// ---------------------------------------------------------------------------
// API METHODS
// ---------------------------------------------------------------------------

export const api = {
    get: <T>(p: string) =>
        request<T>(p, {
            method: "GET",
            cache: "no-store",
            headers: {
                "Cache-Control": "no-cache"
            }
        }),

    post: <T>(p: string, body: unknown) =>
        request<T>(p, {
            method: "POST",
            body: JSON.stringify(body),
        }),

    // ADDED: PUT request support
    put: <T>(p: string, body: unknown) =>
        request<T>(p, {
            method: "PUT",
            body: JSON.stringify(body),
        }),

    patch: <T>(p: string, body: unknown) =>
        request<T>(p, {
            method: "PATCH",
            body: JSON.stringify(body),
        }),

    /**
     * Send a raw File/Blob as the body.
     * Content-Type is taken from the file itself.
     */
    upload: <T>(
        p: string,
        file: File | Blob,
        extraHeaders: Record<string, string> = {}
    ) =>
        request<T>(p, {
            method: "POST",
            body: file,
            headers: {
                "content-type":
                    (file as File).type ||
                    "application/octet-stream",
                ...extraHeaders,
            },
        }),

    del: <T>(p: string) =>
        request<T>(p, {
            method: "DELETE",
        }),
};
