import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { appJwt, loadPrivateKey } from "../src/appAuth.js";
import { runChecks } from "../src/checks.js";
import { createStore } from "../src/store.js";
import { bot, human, json, startApp } from "./helpers.js";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" });
const repoObj = (id, name) => ({ id, name, full_name: `saniya/${name}`, private: false, language: "JavaScript", stargazers_count: 0, owner: { login: "saniya" } });
const calls = [];

function fakeGithub() {
  return async (url, options = {}) => {
    const u = new URL(url);
    const auth = options.headers?.Authorization ?? "";
    calls.push(`${options.method ?? "GET"} ${u.pathname}`);
    if (u.pathname === "/user/installations") return json({ installations: [{ id: 7 }] });
    if (u.pathname === "/user/installations/7/repositories") return json({ repositories: [repoObj(1, "a")] });
    if (u.pathname === "/repos/saniya/a/installation" || u.pathname === "/app/installations/9/access_tokens") {
      const [head, body, sig] = auth.replace("Bearer ", "").split(".");
      assert.equal(JSON.parse(Buffer.from(head, "base64url")).alg, "RS256");
      const claims = JSON.parse(Buffer.from(body, "base64url"));
      assert.equal(claims.iss, 123);
      assert.ok(claims.exp - claims.iat <= 600 && claims.exp > Date.now() / 1000);
      assert.ok(createVerify("RSA-SHA256").update(`${head}.${body}`).verify(publicKey, sig, "base64url"), "JWT signature");
      return u.pathname.endsWith("installation") ? json({ id: 9 }) : json({ token: "inst-token", expires_at: new Date(Date.now() + 3600000).toISOString() });
    }
    assert.equal(auth, "Bearer inst-token");
    const page = u.searchParams.get("page");
    if (page && page !== "1") return json([]);
    if (u.pathname === "/repos/saniya/a/pulls") return json([{ number: 1, title: "Add users", user: human, html_url: "https://github.com/saniya/a/pull/1", state: "open", merged_at: null, head: { sha: "abc" } }]);
    if (u.pathname === "/repos/saniya/a/pulls/1/reviews") return json([{ id: 1, body: "Summary", state: "COMMENTED", user: bot, html_url: "r", submitted_at: "2026-12-24T10:00:00Z" }, { id: 2, body: "mine", user: human }]);
    if (u.pathname === "/repos/saniya/a/pulls/1/comments") return json([{ id: 5, body: "Inline", user: bot, path: "users.js", line: 19, html_url: "c", created_at: "2026-12-24T10:00:00Z" }, { id: 6, body: "human", user: human, path: "x", line: 1 }]);
    if (u.pathname === "/repos/saniya/a/issues/1/comments") return json([{ id: 8, body: "Walkthrough", user: bot, html_url: "i", created_at: "2026-12-24T10:00:00Z" }]);
    throw new Error("unexpected request " + url);
  };
}

let app, store;
before(async () => {
  Object.assign(process.env, { GITHUB_APP_ID: "123", GITHUB_PRIVATE_KEY: pem.replace(/\n/g, "\\n") });
  store = createStore();
  await store.upsertItem("saniya/a", 1, "inline", { id: 1, body: "x" }, { title: "Visible" });
  await store.upsertItem("other/secret", 4, "inline", { id: 2, body: "x" }, { title: "Hidden" });
  app = await startApp({ fetchImpl: fakeGithub(), store });
});
after(() => { app.close(); delete process.env.GITHUB_APP_ID; delete process.env.GITHUB_PRIVATE_KEY; });

const get = (p) => fetch(app.base + p, { headers: { Cookie: app.cookie } });
const post = (body, headers = { "X-Requested-With": "pullora" }) =>
  fetch(app.base + "/api/backfill", { method: "POST", headers: { Cookie: app.cookie, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

test("people only see reviews of repositories they can access", async () => {
  assert.equal((await fetch(app.base + "/api/reviews")).status, 401);
  const list = (await (await get("/api/reviews")).json()).reviews;
  assert.deepEqual(list.map((r) => r.title), ["Visible"]);
  assert.equal((await get("/api/reviews/other/secret/4")).status, 404);
  assert.equal((await get("/api/reviews/saniya/a/99")).status, 404);
  assert.equal((await (await get("/api/reviews/saniya/a/1")).json()).items.length, 1);
});

test("import brings in CodeRabbit comments only, and twice gives the same result", async () => {
  assert.equal((await post({ repo: "saniya/a" }, {})).status, 403);
  assert.equal((await post({ repo: "other/secret" })).status, 404);
  const first = await (await post({ repo: "saniya/a" })).json();
  assert.deepEqual([first.repos, first.pulls, first.imported, first.errors], [1, 1, 3, []]);
  const counts = async () => (await store.get("saniya/a", 1)).counts;
  assert.deepEqual(await counts(), { inline: 2, reviews: 1, summaries: 1 }); // 1 earlier + 1 imported inline
  await post({ all: true });
  assert.deepEqual(await counts(), { inline: 2, reviews: 1, summaries: 1 });
  assert.equal((await store.get("saniya/a", 1)).title, "Add users");
  assert.equal(calls.filter((c) => c.endsWith("/access_tokens")).length, 1, "the installation token is reused");
});

test("import explains what is missing", async () => {
  const keep = process.env.GITHUB_APP_ID;
  delete process.env.GITHUB_APP_ID;
  const res = await post({ all: true });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /GITHUB_APP_ID/);
  process.env.GITHUB_APP_ID = keep;
});

test("private key loading gives clear errors", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "key-"));
  writeFileSync(path.join(dir, "ok.pem"), pem);
  writeFileSync(path.join(dir, "bad.pem"), "not a key");
  assert.ok(loadPrivateKey({ GITHUB_PRIVATE_KEY_PATH: "ok.pem" }, dir));
  assert.ok(loadPrivateKey({ GITHUB_PRIVATE_KEY_PATH: path.join(dir, "ok.pem") }, "/nowhere"));
  assert.throws(() => loadPrivateKey({ GITHUB_PRIVATE_KEY_PATH: "bad.pem" }, dir), /not a valid .pem/);
  assert.throws(() => loadPrivateKey({ GITHUB_PRIVATE_KEY_PATH: "nope.pem" }, dir), /not found/);
  assert.throws(() => loadPrivateKey({}, dir), /No private key/);
  assert.equal(appJwt("Iv1abc", loadPrivateKey({ GITHUB_PRIVATE_KEY: pem })).split(".").length, 3);
});

test("the setup check reports what is right and what is wrong", async () => {
  const env = { GEMINI_API_KEY: "k", GITHUB_APP_SLUG: "pullorakash", GITHUB_CLIENT_ID: "c", GITHUB_CLIENT_SECRET: "s", GITHUB_APP_ID: "123", GITHUB_WEBHOOK_SECRET: "w", SMEE_URL: "https://smee.io/abc", DATABASE_URL: "postgresql://x", SESSION_SECRET: "s", GITHUB_PRIVATE_KEY: pem };
  const dbCheck = async () => ({ name: "neondb", version: "16.4", tables: true });
  const events = ["pull_request", "pull_request_review", "pull_request_review_comment", "issue_comment"];
  const mock = (appInfo) => async (url) => {
    const p = new URL(url).pathname;
    if (p === "/app") return json(appInfo);
    if (p === "/app/hook/config") return json({ url: "https://smee.io/abc", content_type: "json" });
    if (p === "/app/installations") return json([{ id: 1 }]);
    if (p === "/api/health") return json({ webhookConfigured: true });
    throw new Error(p);
  };
  const good = await runChecks({ env, dbCheck, fetchImpl: mock({ name: "Pullorakash", slug: "pullorakash", events, permissions: { pull_requests: "write", contents: "read" } }) });
  assert.deepEqual(good.filter((r) => !r.ok), []);
  const bad = await runChecks({ env, dbCheck, fetchImpl: mock({ name: "Pullorakash", slug: "pullorakash", events: ["pull_request"], permissions: { pull_requests: "read" } }) });
  assert.deepEqual(bad.filter((r) => !r.ok).map((r) => r.label), ["App listens to the 4 pull request events", "Pull requests permission is Read and write", "Contents permission lets the agent read code"]);
  assert.match(bad.find((r) => !r.ok).hint, /issue_comment/);
  const empty = await runChecks({ env: {}, dbCheck, fetchImpl: mock({}) });
  const noTables = await runChecks({ env, fetchImpl: mock({ events }), dbCheck: async () => ({ name: "n", version: "16", tables: false }) });
  assert.ok(noTables.some((r) => !r.ok && r.label === "Database tables exist" && /npm run server/.test(r.hint)));
  const badDb = await runChecks({ env, fetchImpl: mock({ events }), dbCheck: async () => { throw Object.assign(new Error("x"), { code: "28P01" }); } });
  assert.match(badDb.find((r) => !r.ok && r.label === "Database answers").hint, /password/);
  assert.ok(empty.some((r) => !r.ok && r.label.includes("SMEE_URL")));
});
