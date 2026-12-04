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
import { startScheduler, stopScheduler } from "./lib/scheduler.js";

import { metaAuthRouter } from "./routes/metaAuth.js";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5000);
const NODE_ENV = process.env.NODE_ENV || "development";
const IS_PROD = NODE_ENV === "production";

// Only one instance should poll the DB for due posts. On Render this is
// usually a single instance; if you scale horizontally, set
// RUN_SCHEDULER=false on all replicas except one.
const RUN_SCHEDULER = process.env.RUN_SCHEDULER !== "false";

const app = express();

// Render terminates TLS in front of the app — trust the proxy headers.
app.set("trust proxy", 1);

app.use("/api/meta-auth", metaAuthRouter);


app.use("/api/integrations", integrationsRouter);


app.use(helmet({
    // Disable CSP in development so Vite can inject scripts & use WebSockets
    contentSecurityPolicy: IS_PROD ? undefined : false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(morgan(IS_PROD ? "combined" : "dev"));

// Comma-separated allowlist. If unset in prod we fall back to same-origin (Render serves SPA + API together).
const allowedOrigins = (process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

app.use(cors({
    origin: IS_PROD
        ? (allowedOrigins.length ? allowedOrigins : false)
        : ["http://localhost:5000", "http://localhost:5173"],
    credentials: true,
}));

// ── 1. Webhooks FIRST (mounts its own express.raw body parser) ─────
app.use("/api/webhooks", webhooksRouter);

// ── 2. Then JSON for everything else ───────────────────────────────
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => res.json({ ok: true, env: NODE_ENV }));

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

// JSON 404 for unknown API routes
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// --- FRONTEND SETUP ---
async function startServer() {
    if (IS_PROD) {
        const clientDist = path.resolve(__dirname, "../../client/dist");
        app.use(express.static(clientDist, { index: false, maxAge: "1h" }));

        // SPA fallback — works on both Express 4 and 5 (avoids the removed "*" route)
        app.use((req, res, next) => {
            if (req.method !== "GET" && req.method !== "HEAD") return next();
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

    // Error handler goes last, after all routes + static + fallback
    app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        console.error(err);
        res.status(err.status || 500).json({ error: err.message || "Server error" });
    });

    const server = app.listen(PORT, "0.0.0.0", () => {
        console.log(`\n  ✅ HH AI Manager API + Frontend listening on port ${PORT}  (${NODE_ENV})\n`);

        // Kick off the scheduled-post publisher. Safe to call once.
        if (RUN_SCHEDULER) {
            startScheduler();
        } else {
            console.log("[scheduler] disabled (RUN_SCHEDULER=false)");
        }
    });

    // Render sends SIGTERM on redeploy — shut down gracefully so rolling deploys don't hang.
    let shuttingDown = false;
    const shutdown = (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`${signal} received — closing server`);

        // Stop polling so a tick doesn't start mid-shutdown.
        stopScheduler();

        // Close the HTTP server; Render kills after 30 s, we give it 10.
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