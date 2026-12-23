import express from "express";
import { agentHandler } from "./agent.js";
import { geminiStream } from "./gemini.js";

export function createApp({ streamText = geminiStream } = {}) {
  const app = express();

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", aiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post("/agent", express.json({ limit: "1mb" }), agentHandler(streamText));

  return app;
}
