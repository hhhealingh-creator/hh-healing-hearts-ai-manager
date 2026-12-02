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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5000);
const NODE_ENV = process.env.NODE_ENV || "development";

const app = express();

app.use(helmet({
    // Disable CSP in development so Vite can inject scripts & use WebSockets
    contentSecurityPolicy: NODE_ENV === "production" ? undefined : false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(morgan(NODE_ENV === "production" ? "combined" : "dev"));
app.use(
    cors({
        origin: NODE_ENV === "production" ? true : [process.env.CLIENT_ORIGIN || "http://localhost:5000"],
        credentials: true,
    })
);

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

// --- FRONTEND SETUP ---
async function startServer() {
    if (NODE_ENV === "production") {
        const clientDist = path.resolve(__dirname, "../../client/dist");
        app.use(express.static(clientDist));

        app.get("*", (req, res, next) => {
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

    app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        console.error(err);
        res.status(500).json({ error: err.message || "Server error" });
    });

    app.listen(PORT, "0.0.0.0", () => {
        console.log(`\n  ✅ HH AI Manager API + Frontend listening on http://localhost:${PORT}  (${NODE_ENV})\n`);
    });
}

startServer();