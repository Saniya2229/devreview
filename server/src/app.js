import express from "express";
import { HttpAgent } from "@ag-ui/client";
import { CopilotRuntime } from "@copilotkit/runtime/v2";
import { createCopilotExpressHandler } from "@copilotkit/runtime/v2/express";
import { agentHandler } from "./agent.js";
import { geminiStream } from "./gemini.js";

export function createApp({ streamText = geminiStream, port = 4000 } = {}) {
  const app = express();

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", aiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post("/agent", express.json({ limit: "1mb" }), agentHandler(streamText));

  const runtime = new CopilotRuntime({
    agents: { devreview: new HttpAgent({ url: `http://127.0.0.1:${port}/agent` }) },
  });
  app.use(createCopilotExpressHandler({ runtime, basePath: "/api/copilotkit" }));

  return app;
}
