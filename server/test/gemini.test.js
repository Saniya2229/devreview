import { test } from "node:test";
import assert from "node:assert/strict";
import { geminiGenerate, geminiStream } from "../src/gemini.js";
import { toolDefinitions } from "../src/tools.js";

const chunks = (...parts) => async () => (async function* () { for (const p of parts) yield { candidates: [{ content: { parts: p } }] }; })();
const collect = async (it) => { const out = []; for await (const e of it) out.push(e); return out; };

test("text is streamed and hidden thoughts are not shown", async () => {
  const client = { models: { generateContentStream: chunks([{ text: "Hel" }], [{ text: "secret thoughts", thought: true }, { text: "lo" }]) } };
  assert.deepEqual(await collect(geminiGenerate({ contents: [], client })), [{ type: "text", delta: "Hel" }, { type: "text", delta: "lo" }]);
  assert.deepEqual(await collect(geminiStream({ contents: [], client })), ["Hel", "lo"]);
});

test("tool requests are handed over with Gemini's own parts, signature included", async () => {
  let request;
  const parts = [{ text: "Checking. " }, { functionCall: { name: "readFile", args: { path: "a.js" }, id: "f1" }, thoughtSignature: "SIG" }, { functionCall: { name: "listFindings" } }];
  const client = { models: { generateContentStream: async (r) => { request = r; return chunks(parts.slice(0, 2), parts.slice(2))(); } } };
  const events = await collect(geminiGenerate({ contents: [{ role: "user", parts: [{ text: "hi" }] }], systemInstruction: "sys", tools: toolDefinitions, client }));
  assert.deepEqual(events[0], { type: "text", delta: "Checking. " });
  assert.deepEqual(events[1].calls, [{ id: "f1", name: "readFile", args: { path: "a.js" } }, { id: undefined, name: "listFindings", args: {} }]);
  assert.deepEqual(events[1].modelParts, parts);
  assert.deepEqual(request.config.tools, [{ functionDeclarations: toolDefinitions }]);
  assert.equal(request.config.systemInstruction, "sys");
  assert.ok(request.config.abortSignal);
  assert.equal(request.contents[0].role, "user");
});

test("no tools are sent when none are offered", async () => {
  let request;
  const client = { models: { generateContentStream: async (r) => { request = r; return chunks([{ text: "x" }])(); } } };
  await collect(geminiGenerate({ contents: [], tools: [], client }));
  assert.equal("tools" in request.config, false);
});

test("errors keep their status so the agent can decide what to do", async () => {
  const client = { models: { generateContentStream: async () => { throw Object.assign(new Error("Invalid tool"), { status: 400 }); } } };
  await assert.rejects(collect(geminiGenerate({ contents: [], client })), (e) => e.status === 400 && /Gemini error/.test(e.message) && /Invalid tool/.test(e.message));
});

test("asks for the key when it is missing", async () => {
  const keep = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(collect(geminiGenerate({ contents: [] })), /GEMINI_API_KEY is missing/);
  if (keep) process.env.GEMINI_API_KEY = keep;
});

test("tool descriptions are valid for Gemini", () => {
  assert.deepEqual(toolDefinitions.map((t) => t.name), ["readFile", "getFileDiff", "draftReply", "listFindings", "listReviews"]);
  for (const t of toolDefinitions) {
    assert.match(t.name, /^[a-zA-Z_][\w.-]{0,63}$/);
    assert.ok(t.description.length > 10);
    assert.equal(t.parametersJsonSchema.type, "object");
    for (const need of t.parametersJsonSchema.required ?? []) assert.ok(need in t.parametersJsonSchema.properties);
  }
});
