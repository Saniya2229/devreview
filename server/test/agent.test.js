import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpAgent } from "@ag-ui/client";
import { createApp } from "../src/app.js";
import { createSessions } from "../src/sessions.js";
import { parseFinding } from "../src/agent.js";

async function run(streamText, finding) {
  const sessions = createSessions("test");
  const cookie = `pullora_sid=${sessions.create({ token: "t", user: { login: "x" } }, 60000)}`;
  const server = createApp({ streamText, sessions }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const agent = new HttpAgent({ url: `http://127.0.0.1:${server.address().port}/agent`, headers: { Cookie: cookie } });
  agent.addMessage({ id: "m1", role: "user", content: "Explain this simply" });
  const seen = { steps: [], tools: 0 };
  try {
    await agent.runAgent({ forwardedProps: { finding } }, {
      onStepStartedEvent: ({ event }) => seen.steps.push(event.stepName),
      onToolCallStartEvent: () => seen.tools++,
    });
  } finally {
    server.close();
  }
  seen.answer = agent.messages.filter((m) => m.role === "assistant").map((m) => m.content).join("");
  return seen;
}

const finding = { file: "users.js", line: 19, title: "Loop runs one step too far", severity: "Major", body: "Stop before scores.length. Use i < scores.length." };

test("loads the finding, shows steps and streams the answer", async () => {
  const seen = await run(async function* ({ systemInstruction }) {
    assert.ok(systemInstruction.includes("Use i < scores.length."));
    assert.ok(systemInstruction.includes("Major"));
    yield "Use ";
    yield "<.";
  }, finding);
  assert.deepEqual(seen.steps, ["Loaded finding, users.js line 19", "Writing a simple answer"]);
  assert.equal(seen.tools, 0);
  assert.equal(seen.answer, "Use <.");
});

test("an AI error becomes a message in the chat", async () => {
  const seen = await run(async function* () {
    throw new Error("quota reached");
  }, finding);
  assert.ok(seen.answer.includes("quota reached"));
});

test("the finding sent by the browser is checked and trimmed", () => {
  assert.equal(parseFinding(null), null);
  assert.equal(parseFinding({ file: "x.js", line: 3 }), null); // no title
  const f = parseFinding({ file: "x.js", line: -4, title: "T", body: "b".repeat(9000), severity: 5 });
  assert.equal(f.line, null);
  assert.equal(f.body.length, 4000);
  assert.equal(f.severity, "");
  assert.equal(parseFinding({ title: "Only a title" }).file, "");
});
