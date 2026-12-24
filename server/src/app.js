import express from "express";
import { agentHandler } from "./agent.js";
import { createRouter } from "./auth.js";
import { getConfig, githubReady } from "./config.js";
import { createGithub } from "./github.js";
import { geminiStream } from "./gemini.js";
import { createSessions } from "./sessions.js";

export function createApp({ streamText = geminiStream, fetchImpl = fetch, sessions = createSessions() } = {}) {
  const app = express();
  const { router, requireLogin } = createRouter({ sessions, github: createGithub(fetchImpl) });

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", aiKey: Boolean(process.env.GEMINI_API_KEY), githubConfigured: githubReady(getConfig()) });
  });
  app.use(router);
  app.post("/agent", requireLogin, express.json({ limit: "1mb" }), agentHandler(streamText));

  return app;
}
