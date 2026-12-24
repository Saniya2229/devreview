import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpAgent } from "@ag-ui/client";
import { createApp } from "../src/app.js";
import { createSessions } from "../src/sessions.js";
import { parseFinding } from "../src/tools.js";

async function run(streamText, finding) {
  const sessions = createSessions("test");
  const cookie = `pullora_sid=${sessions.create({ token: "t", user: { login: "x" } }, 60000)}`;
  const server = createApp({ streamText, sessions }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const agent = new HttpAgent({ url: `http://127.0.0.1:${server.address().port}/agent`, headers: { Cookie: cookie } });
  agent.addMessage({ id: "m1", role: "user", content: "Explain this simply" });
  const seen = { steps: [], tool: null, result: "" };
  try {
    await agent.runAgent({ forwardedProps: { finding } }, {
      onStepStartedEvent: ({ event }) => seen.steps.push(event.stepName),
      onToolCallEndEvent: ({ toolCallName, toolCallArgs }) => (seen.tool = { toolCallName, toolCallArgs }),
      onToolCallResultEvent: ({ event }) => (seen.result = event.content),
    });
  } finally {
    server.close();
  }
  seen.answer = agent.messages.filter((m) => m.role === "assistant").map((m) => m.content).join("");
  return seen;
}

const finding = { file: "users.js", line: 19, title: "Loop runs one step too far" };

test("reads the code, shows steps and streams the answer", async () => {
  const seen = await run(async function* ({ systemInstruction }) {
    assert.ok(systemInstruction.includes("i <= scores.length"));
    yield "Use ";
    yield "<.";
  }, finding);
  assert.deepEqual(seen.steps, [
    "Loaded finding, users.js line 19",
    "Read users.js, lines 15 to 23",
    "Writing a simple answer",
  ]);
  assert.equal(seen.tool.toolCallName, "readFile");
  assert.deepEqual(seen.tool.toolCallArgs, { file: "users.js", from: 15, to: 23 });
  assert.equal(seen.result.split("\n").length, 9);
  assert.equal(seen.answer, "Use <.");
});

test("an AI error becomes a message in the chat", async () => {
  const seen = await run(async function* () {
    throw new Error("quota reached");
  }, finding);
  assert.ok(seen.answer.includes("quota reached"));
});

test("only the known sample file can be read", () => {
  assert.equal(parseFinding({ file: "../../.env", line: 1 }), null);
  assert.equal(parseFinding({ file: "users.js", line: 0 }), null);
  assert.ok(parseFinding(finding));
});
