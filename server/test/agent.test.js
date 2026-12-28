import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpAgent } from "@ag-ui/client";
import { parseFinding, parsePr, toGeminiContents } from "../src/agent.js";
import { createMemoryChats } from "../src/chats.js";
import { createStore } from "../src/store.js";
import { githubFetch, startApp } from "./helpers.js";

const FILE = Array.from({ length: 30 }, (_, i) => `code ${i + 1}`).join("\n");
const finding = { file: "users.js", line: 5, title: "Loop runs one step too far", severity: "Major", body: "Stop before scores.length." };
const pr = { repo: "saniya/a", number: 1, findingId: 7 };
const okApp = (extra = {}) => ({
  isConfigured: () => true, installationToken: async () => "t", text: async () => FILE,
  pages: async () => [{ filename: "users.js", status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1 @@\n+x" }],
  request: async () => ({ head: { sha: "s" } }), ...extra,
});

const evs = (...events) => async function* () { for (const e of events) yield e; };
const say = (delta) => ({ type: "text", delta });
const callOf = (name, args = {}, id) => ({ type: "calls", calls: [{ name, args, id }], modelParts: [{ functionCall: { name, args, id }, thoughtSignature: "SIG" }] });

function scripted(...rounds) {
  const seen = [];
  return {
    seen,
    async *generate(args) {
      seen.push({ contents: structuredClone(args.contents), tools: args.tools.map((t) => t.name), system: args.systemInstruction });
      yield* rounds[Math.min(seen.length - 1, rounds.length - 1)](args);
    },
  };
}

async function run(model, { appAuth = okApp(), chats = createMemoryChats(), body = { finding, pr }, question = "Explain this simply" } = {}) {
  const store = createStore();
  await store.upsertPr("saniya/a", 1, { headSha: "abc", title: "T" });
  const app = await startApp({ model, appAuth, chats, store, fetchImpl: githubFetch(), user: { id: 1, login: "saniya" } });
  const agent = new HttpAgent({ url: `${app.base}/agent`, headers: { Cookie: app.cookie } });
  agent.addMessage({ id: "m1", role: "user", content: question });
  const seen = { steps: [], tools: [] };
  try {
    await agent.runAgent({ forwardedProps: body }, {
      onStepStartedEvent: ({ event }) => seen.steps.push(event.stepName),
      onToolCallEndEvent: ({ toolCallName, toolCallArgs }) => seen.tools.push({ name: toolCallName, args: toolCallArgs }),
      onToolCallResultEvent: ({ event }) => (seen.tools.findLast((t) => !t.result).result = event.content),
    });
  } finally { /* closed below so the caller can still use the app */ }
  seen.texts = agent.messages.filter((m) => m.role === "assistant" && m.content).map((m) => m.content);
  seen.answer = seen.texts.join("");
  return { seen, app, chats };
}

test("reads the real code first, shows the steps and streams the answer", async () => {
  const model = scripted(evs(say("Use "), say("<.")));
  const { seen, app, chats } = await run(model);
  try {
    assert.deepEqual(seen.steps, ["Loaded finding, users.js line 5", "Read users.js, lines 1 to 13", "Writing a simple answer"]);
    assert.deepEqual(seen.tools.map((t) => [t.name, t.args]), [["readFile", { path: "users.js", from: 1, to: 13 }]]);
    assert.match(seen.tools[0].result, /^users\.js, lines 1 to 13 of 30:\n1: code 1/);
    assert.ok(model.seen[0].system.includes("CODE:\nusers.js, lines 1 to 13") && model.seen[0].system.includes("Stop before scores.length."));
    assert.deepEqual(model.seen[0].tools, ["readFile", "getFileDiff", "draftReply", "listFindings", "listReviews"]);
    assert.equal(seen.answer, "Use <.");
    assert.deepEqual(await chats.load(1, "saniya/a", 1, 7), [{ role: "user", content: "Explain this simply" }, { role: "assistant", content: "Use <." }]);
  } finally { app.close(); }
});

test("the model can use more tools, and its hidden thought signature is passed back", async () => {
  const model = scripted(
    async function* () { yield say("Let me check. "); yield { ...callOf("getFileDiff", { path: "users.js" }, "c1") }; },
    evs(say("Done.")),
  );
  const { seen, app } = await run(model);
  try {
    assert.deepEqual(seen.tools.map((t) => t.name), ["readFile", "getFileDiff"]);
    assert.match(seen.tools[1].result, /^users\.js \(modified, \+1 -0\)/);
    assert.deepEqual(seen.texts, ["Let me check. ", "Done."], "text is closed before the tool and a new message opens after");
    const second = model.seen[1].contents;
    assert.equal(second.at(-2).role, "model");
    assert.equal(second.at(-2).parts[0].thoughtSignature, "SIG");
    assert.equal(second.at(-1).role, "user");
    assert.deepEqual([second.at(-1).parts[0].functionResponse.id, second.at(-1).parts[0].functionResponse.name], ["c1", "getFileDiff"]);
    assert.match(second.at(-1).parts[0].functionResponse.response.output, /\+1 -0/);
  } finally { app.close(); }
});

test("an unknown tool is answered with an error the model can read", async () => {
  const model = scripted(evs(callOf("deleteEverything")), evs(say("ok")));
  const { seen, app } = await run(model);
  try {
    assert.match(model.seen[1].contents.at(-1).parts[0].functionResponse.response.output, /^ERROR: there is no tool called deleteEverything/);
    assert.equal(seen.answer, "ok");
  } finally { app.close(); }
});

test("the model must answer after a few rounds of tools", async () => {
  const model = scripted(evs(callOf("listFindings")), evs(callOf("listFindings")), evs(callOf("listFindings")), evs(say("Final.")));
  const { seen, app } = await run(model);
  try {
    assert.deepEqual(model.seen.map((s) => s.tools.length), [5, 5, 5, 0]);
    assert.equal(seen.answer, "Final.");
  } finally { app.close(); }
});

test("six tool calls at once: four run, all six get an answer", async () => {
  const six = { type: "calls", calls: Array.from({ length: 6 }, (_, i) => ({ name: "listFindings", args: {}, id: "c" + i })), modelParts: [] };
  const model = scripted(evs(six), evs(say("ok")));
  const { seen, app } = await run(model);
  try {
    assert.equal(seen.tools.filter((t) => t.name === "listFindings").length, 4);
    const parts = model.seen[1].contents.at(-1).parts;
    assert.equal(parts.length, 6);
    assert.equal(parts[5].functionResponse.response.output, "ERROR: too many tool calls at once");
  } finally { app.close(); }
});

test("if the model refuses the tools, it still answers without them", async () => {
  const seenTools = [];
  const model = { async *generate(args) { seenTools.push(args.tools.length); if (args.tools.length) throw Object.assign(new Error("bad schema"), { status: 400 }); yield say("Plain answer."); } };
  const { seen, app } = await run(model);
  try {
    assert.deepEqual(seenTools, [5, 0]);
    assert.equal(seen.answer, "Plain answer.");
  } finally { app.close(); }
});

test("an AI error becomes a message in the chat and is not saved", async () => {
  const { seen, app, chats } = await run({ async *generate() { throw Object.assign(new Error("quota reached"), { status: 429 }); } });
  try {
    assert.match(seen.answer, /Sorry, the AI could not answer\.\nquota reached/);
    assert.deepEqual(await chats.load(1, "saniya/a", 1, 7), []);
  } finally { app.close(); }
});

test("an empty answer gets a friendly message and is not saved", async () => {
  const { seen, app, chats } = await run(scripted(evs()));
  try {
    assert.match(seen.answer, /could not write an answer/);
    assert.deepEqual(await chats.load(1, "saniya/a", 1, 7), []);
  } finally { app.close(); }
});

test("without the GitHub App credentials the agent still answers", async () => {
  const { seen, app } = await run(scripted(evs(say("From the comment."))), { appAuth: okApp({ isConfigured: () => false }) });
  try {
    assert.deepEqual(seen.steps.slice(0, 2), ["Loaded finding, users.js line 5", "Tried to read users.js"]);
    assert.match(seen.tools[0].result, /^ERROR: .*App ID and private key are not set/);
    assert.equal(seen.answer, "From the comment.");
  } finally { app.close(); }
});

test("only repositories the person can see, and a chat without a pull request has no tools", async () => {
  const model = scripted(evs(say("x")));
  const app = await startApp({ model, appAuth: okApp(), fetchImpl: githubFetch(), user: { id: 1, login: "saniya" } });
  const post = (body, cookie = app.cookie) => fetch(`${app.base}/agent`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ threadId: "t", runId: "r", messages: [{ role: "user", content: "hi" }], forwardedProps: body }),
  });
  try {
    assert.equal((await post({ pr: { ...pr, repo: "other/secret" }, finding })).status, 403);
    assert.equal((await post({ pr }, null)).status, 401);
    assert.equal((await fetch(`${app.base}/agent`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: app.cookie }, body: "{}" })).status, 400);
    const noPr = await post({ pr: { repo: "../../x", number: 1 }, finding });
    assert.equal(noPr.status, 200);
    await noPr.text();
    assert.deepEqual(model.seen[0].tools, []);
  } finally { app.close(); }
});

test("saved conversations are private, can be read and can be cleared", async () => {
  const { app, chats } = await run(scripted(evs(say("Saved answer."))));
  const get = (q, cookie = app.cookie) => fetch(`${app.base}/api/chat?${q}`, { headers: { Cookie: cookie } });
  try {
    const mine = await (await get("repo=saniya/a&number=1&finding=7")).json();
    assert.deepEqual(mine.messages, [{ role: "user", content: "Explain this simply" }, { role: "assistant", content: "Saved answer." }]);
    assert.deepEqual((await (await get("repo=saniya/a&number=1")).json()).messages, [], "another finding is another conversation");
    const other = `pullora_sid=${app.sessions.create({ token: "tok", user: { id: 2, login: "mallory" } }, 60000)}`;
    assert.deepEqual((await (await get("repo=saniya/a&number=1&finding=7", other)).json()).messages, []);
    assert.equal((await get("repo=other/secret&number=1")).status, 404);
    assert.equal((await get("repo=bad&number=x")).status, 400);
    assert.equal((await fetch(`${app.base}/api/chat?repo=saniya/a&number=1&finding=7`, { method: "DELETE", headers: { Cookie: app.cookie } })).status, 403);
    const del = await fetch(`${app.base}/api/chat?repo=saniya/a&number=1&finding=7`, { method: "DELETE", headers: { Cookie: app.cookie, "X-Requested-With": "pullora" } });
    assert.equal(del.status, 204);
    assert.deepEqual(await chats.load(1, "saniya/a", 1, 7), []);
  } finally { app.close(); }
});

test("what the browser sends is checked and trimmed", () => {
  assert.equal(parseFinding(null), null);
  assert.equal(parseFinding({ file: "x.js", line: 3 }), null);
  const f = parseFinding({ file: "x.js", line: -4, title: "T", body: "b".repeat(9000), severity: 5 });
  assert.deepEqual([f.line, f.body.length, f.severity], [null, 4000, ""]);
  assert.deepEqual(parsePr({ repo: "a/b", number: 2 }), { repo: "a/b", number: 2, findingId: 0 });
  for (const bad of [null, { repo: "../x", number: 1 }, { repo: "a/b", number: 0 }, { repo: "a/b/c", number: 1 }, { repo: "a b/c", number: 1 }, { number: 1 }]) assert.equal(parsePr(bad), null);
  const merged = toGeminiContents([
    { role: "assistant", content: "stray first answer" }, { role: "user", content: "one" }, { role: "user", content: "two" },
    { role: "tool", content: "ignored" }, { role: "assistant", content: "" }, { role: "assistant", content: "answer" },
  ]);
  assert.deepEqual(merged.map((c) => [c.role, c.parts[0].text]), [["user", "one\n\ntwo"], ["model", "answer"]]);
  assert.equal(toGeminiContents(Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: String(i) }))).length <= 20, true);
});
