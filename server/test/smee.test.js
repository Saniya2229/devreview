import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import SmeeClient from "smee-client";
import { bot, inline, sign, startApp } from "./helpers.js";

// A pretend smee.io: it sends one GitHub event through a real SmeeClient into our webhook route.
test("a real smee-client delivers a signed event to the webhook route", async () => {
  process.env.GITHUB_WEBHOOK_SECRET = "whsec";
  const app = await startApp();
  const body = inline("created", { id: 77, body: "<details>a & b</details>", user: bot });
  const original = JSON.stringify(body).replace(/[<>&]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  const fake = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.write("event: ready\ndata: {}\n\n");
    res.write(`data: ${JSON.stringify({ "x-github-event": "pull_request_review_comment", "x-github-delivery": "z1", "x-hub-signature-256": sign("whsec", original), body })}\n\n`);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => fake.once("listening", r));

  const quiet = { info() {}, error() {} };
  const client = new SmeeClient({ source: `http://127.0.0.1:${fake.address().port}/chan`, target: `${app.base}/webhooks/github`, logger: quiet });
  try {
    await client.start();
    for (let i = 0; i < 50 && !(await app.store.get("saniya/a", 1)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await app.store.get("saniya/a", 1))?.items[0].body, "<details>a & b</details>");
  } finally {
    await client.stop();
    fake.closeAllConnections();
    fake.close();
    app.close();
  }
});
