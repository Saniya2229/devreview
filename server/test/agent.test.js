import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";

async function ask(streamText) {
  const server = createApp({ streamText }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/agent`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ threadId: "t", runId: "r", messages: [{ role: "user", content: "hi" }] }),
  });
  const body = await res.text();
  server.close();
  return body;
}

test("streams the answer as AG-UI events", async () => {
  const body = await ask(async function* () {
    yield "Hel";
    yield "lo";
  });
  for (const type of ["RUN_STARTED", "TEXT_MESSAGE_CONTENT", "TEXT_MESSAGE_END", "RUN_FINISHED"]) {
    assert.ok(body.includes(type), type);
  }
});

test("reports AI errors", async () => {
  const body = await ask(async function* () {
    throw new Error("quota reached");
  });
  assert.ok(body.includes("quota reached"));
  assert.ok(body.includes("RUN_FINISHED"));
});
