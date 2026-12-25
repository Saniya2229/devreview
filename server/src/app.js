import express from "express";
import { agentHandler } from "./agent.js";
import { createAppAuth } from "./appAuth.js";
import { createRouter } from "./auth.js";
import { appReady, getConfig, githubReady } from "./config.js";
import { createGithub } from "./github.js";
import { geminiStream } from "./gemini.js";
import { createReviewsRouter } from "./reviews.js";
import { createSessions } from "./sessions.js";
import { createStore } from "./store.js";
import { webhookHandler } from "./webhooks.js";

export function createApp({
  streamText = geminiStream,
  fetchImpl = fetch,
  sessions = createSessions(),
  store = createStore(),
  appAuth = createAppAuth({ fetchImpl }),
  backfill,
} = {}) {
  const app = express();
  const github = createGithub(fetchImpl);
  const { router, requireLogin } = createRouter({ sessions, github });

  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      aiKey: Boolean(process.env.GEMINI_API_KEY),
      githubConfigured: githubReady(getConfig()),
      webhookConfigured: Boolean(getConfig().webhookSecret),
      appConfigured: appReady(),
    });
  });

  // GitHub signs the raw bytes, so this route must read the body as raw bytes.
  app.post("/webhooks/github", express.raw({ type: () => true, limit: "5mb" }), webhookHandler({ store }));

  app.use(router);
  app.use(createReviewsRouter({ requireLogin, github, store, appAuth, sessions, backfill }));
  app.post("/agent", requireLogin, express.json({ limit: "1mb" }), agentHandler(streamText));

  return app;
}
