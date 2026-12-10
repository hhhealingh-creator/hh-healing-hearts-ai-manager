import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import { authRouter } from "./routes/auth.js";
import { accountsRouter } from "./routes/accounts.js";
import { postsRouter } from "./routes/posts.js";
import { commentsRouter } from "./routes/comments.js";
import { agentsRouter } from "./routes/agents.js";
import { settingsRouter } from "./routes/settings.js";
import { activityRouter } from "./routes/activity.js";
import { analyticsRouter } from "./routes/analytics.js";
import { integrationsRouter } from "./routes/integrations.js";
import { syncRouter } from "./routes/sync.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { mediaRouter } from "./routes/media.js";
import { startScheduler, stopScheduler } from "./lib/scheduler.js";

import { metaAuthRouter } from "./routes/metaAuth.js";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5000);
const NODE_ENV = process.env.NODE_ENV || "development";
const IS_PROD = NODE_ENV === "production";

// Only one instance should poll the DB for due posts.
const RUN_SCHEDULER = process.env.RUN_SCHEDULER !== "false";

const app = express();

// Render terminates TLS in front of the app — trust the proxy headers.
app.set("trust proxy", 1);

// ── Security headers ──────────────────────────────────────────────
// In production we allow Supabase storage (images) and Supabase API
// (fetch / WebSocket) so generated & uploaded images render in the SPA.
app.use(
    helmet({
        // Disable CSP entirely in development so Vite can inject scripts
        // and use WebSockets without complaint.
        contentSecurityPolicy: IS_PROD
            ? {
                useDefaults: true,
                directives: {
                    "img-src": [
                        "'self'",
                        "data:",
                        "blob:",
                        "https://*.supabase.co",
                    ],
                    "connect-src": [
                        "'self'",
                        "https://*.supabase.co",
                        "wss://*.supabase.co",
                    ],
                    "media-src": [
                        "'self'",
                        "https://*.supabase.co",
                    ],
                },
            }
            : false,
        // Allow cross-origin reads of Supabase-hosted media.
        crossOriginResourcePolicy: { policy: "cross-origin" },
    })
);

app.use(morgan(IS_PROD ? "combined" : "dev"));

// Comma-separated allowlist. If unset in prod we fall back to same-origin.
const allowedOrigins = (process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

app.use(
    cors({
        origin: IS_PROD
            ? allowedOrigins.length
                ? allowedOrigins
                : false
            : ["http://localhost:5000", "http://localhost:5173"],
        credentials: true,
    })
);

// ── Webhooks FIRST (mounts its own express.raw body parser) ────────
app.use("/api/webhooks", webhooksRouter);

// ── Then JSON for everything else ─────────────────────────────────
// NOTE: express.json() only parses Content-Type: application/json.
// Image bodies (image/png, image/jpeg, …) pass through untouched,
// so express.raw({ type: "image/*" }) inside mediaRouter still works.
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) =>
    res.json({ ok: true, env: NODE_ENV })
);

// ── API routes ────────────────────────────────────────────────────
app.use("/api/meta-auth", metaAuthRouter);
app.use("/api/auth", authRouter);
app.use("/api/accounts", accountsRouter);
app.use("/api/posts", postsRouter);
app.use("/api/comments", commentsRouter);
app.use("/api/agents", agentsRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/activity", activityRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/integrations", integrationsRouter);
app.use("/api/sync", syncRouter);
app.use("/api/media", mediaRouter);

// JSON 404 for unknown API routes — MUST be after all API routers.
app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Not found" })
);

// --- FRONTEND SETUP ---
async function startServer() {
    if (IS_PROD) {
        const clientDist = path.resolve(
            __dirname,
            "../../client/dist"
        );
        app.use(
            express.static(clientDist, {
                index: false,
                maxAge: "1h",
            })
        );

        // SPA fallback
        app.use((req, res, next) => {
            if (
                req.method !== "GET" &&
                req.method !== "HEAD"
            )
                return next();
            if (req.path.startsWith("/api")) return next();
            res.sendFile(path.join(clientDist, "index.html"));
        });
    } else {
        const { createServer } = await import("vite");
        const vite = await createServer({
            root: path.resolve(__dirname, "../../client"),
            server: { middlewareMode: true },
            appType: "spa",
        });
        app.use(vite.middlewares);
    }

    // Error handler goes last
    app.use(
        (
            err: any,
            _req: express.Request,
            res: express.Response,
            _next: express.NextFunction
        ) => {
            console.error(err);
            res.status(err.status || 500).json({
                error: err.message || "Server error",
            });
        }
    );

    const server = app.listen(PORT, "0.0.0.0", () => {
        console.log(
            `\n  ✅ HH AI Manager API + Frontend listening on port ${PORT}  (${NODE_ENV})\n`
        );

        if (RUN_SCHEDULER) {
            startScheduler();
        } else {
            console.log(
                "[scheduler] disabled (RUN_SCHEDULER=false)"
            );
        }
    });

    let shuttingDown = false;
    const shutdown = (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(
            `${signal} received — closing server`
        );

        stopScheduler();

        server.close(() => {
            console.log("HTTP server closed");
            process.exit(0);
        });
        setTimeout(() => process.exit(1), 10_000).unref();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
});