import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createDb, migrate, normalizeUrl } from "../src/db.js";
import { createDbPrefs } from "../src/prefs.js";
import { createDbStore } from "../src/dbStore.js";
import { createDbChats, createMemoryChats } from "../src/chats.js";
import { createSessions, decrypt, encrypt } from "../src/sessions.js";
import { createStore } from "../src/store.js";
import { createMemoryPrefs } from "../src/prefs.js";
import { bot, inline, json, pull_request, repository, send, startApp } from "./helpers.js";

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : "set TEST_DATABASE_URL to run the database tests";
let db;

before(async () => {
  if (!URL_) return;
  db = createDb(URL_);
  const { rows } = await db.query("SELECT current_database() AS name");
  // This test wipes every table, so it refuses to touch a database that is not clearly a test one.
  if (!/test/i.test(rows[0].name)) throw new Error(`TEST_DATABASE_URL points at "${rows[0].name}". Use a database with "test" in its name.`);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
});
after(async () => { await db?.close(); });

test("the connection link is cleaned for Neon", () => {
  const out = normalizeUrl("postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require");
  assert.match(out, /sslmode=verify-full/);
  assert.equal(new URL(out).hostname, "ep-x-pooler.eu-central-1.aws.neon.tech");
  assert.throws(() => normalizeUrl("not a link"), /not a valid link/);
});

test("secrets are encrypted and cannot be read with another key", () => {
  const packed = encrypt("secret-1", "gho_token");
  assert.ok(!packed.includes("gho_token"));
  assert.equal(decrypt("secret-1", packed), "gho_token");
  assert.throws(() => decrypt("secret-2", packed));
});

test("migrations create the tables once", { skip }, async () => {
  assert.deepEqual(await migrate(db), ["001_init", "002_chat_messages", "003_posted_replies"]);
  assert.deepEqual(await migrate(db), []);
});

const stores = [["memory store", () => createStore(), false], ["database store", () => createDbStore(db), skip]];
for (const [name, make, skipThis] of stores) {
  test(`${name}: saves, updates and removes review data`, { skip: skipThis }, async () => {
    const store = make();
    const repo = `Test/${name.split(" ")[0]}-${Date.now()}`;
    const mine = new Set([repo.toLowerCase()]);
    const major = "⚠️ **Major** · Correctness\n\n**Stop early.** details";

    await store.upsertPr(repo, 1, { title: "First", author: "sam", state: "open", url: "u", headSha: "abc" });
    await store.upsertPr(repo.toUpperCase(), 1, { title: null, state: "merged" }); // same PR, other letter case
    await Promise.all(Array.from({ length: 8 }, () => store.upsertItem(repo, 1, "inline", { id: 3100000000, body: major, path: "a.js", line: 7, createdAt: "2026-12-24T10:00:00Z" })));
    await store.upsertItem(repo, 1, "inline", { id: 5, body: "plain note", path: "b.js", line: "x", createdAt: "garbage" });
    await store.upsertItem(repo, 1, "review", { id: 6, body: "Summary", state: "commented" });
    await store.upsertItem(repo, 1, "summary", { id: 7, body: "x".repeat(25000) });

    const list = await store.list(mine);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].title, list[0].author, list[0].state, list[0].headSha], ["First", "sam", "merged", "abc"]);
    assert.deepEqual(list[0].counts, { inline: 2, reviews: 1, summaries: 1 });
    assert.deepEqual(list[0].severity, { critical: 0, major: 1, other: 1 });
    assert.equal(typeof list[0].updatedAt, "string");

    const detail = await store.get(repo, 1);
    const big = detail.items.find((i) => i.kind === "inline" && i.id === 3100000000);
    assert.equal(typeof big.id, "number");
    assert.deepEqual([big.path, big.line, big.createdAt], ["a.js", 7, "2026-12-24T10:00:00.000Z"]);
    const odd = detail.items.find((i) => i.id === 5);
    assert.deepEqual([odd.line, odd.createdAt], [null, null]);
    assert.equal(detail.items.find((i) => i.kind === "summary").body.length, 20000);
    assert.equal(detail.items.find((i) => i.kind === "review").state, "commented");

    await store.upsertItem(repo, 1, "inline", { id: 5, body: "changed note", path: "b.js", line: 9 });
    assert.equal((await store.get(repo, 1)).items.find((i) => i.id === 5).body, "changed note");
    assert.equal(await store.removeItem(repo, 1, "inline", 5), true);
    assert.equal(await store.removeItem(repo, 1, "inline", 5), false);
    assert.equal((await store.get(repo, 1)).counts.inline, 1);
    assert.equal(await store.get(repo, 99), null);
    assert.deepEqual(await store.list(new Set(["someone/else"])), []);
    assert.deepEqual(await store.list(new Set()), []);
  });
}

test("logins survive a restart and the token is stored encrypted", { skip }, async () => {
  const user = { id: 424242, login: "saniya", avatarUrl: "https://a/x.png" };
  const first = createSessions("the-secret", { db });
  const cookie = first.create({ token: "gho_realtoken", user }, 60000);
  for (let i = 0; i < 50 && (await db.query("SELECT 1 FROM sessions")).rowCount === 0; i++) await new Promise((r) => setTimeout(r, 50));
  const raw = (await db.query("SELECT token_enc FROM sessions")).rows[0].token_enc;
  assert.ok(!raw.includes("gho_realtoken"));

  const second = createSessions("the-secret", { db }); // pretend the server restarted
  assert.equal(await second.load(), 1);
  const found = second.fromRequest({ headers: { cookie: `pullora_sid=${cookie}` } });
  assert.deepEqual([found.token, found.user], ["gho_realtoken", user]);

  const other = createSessions("another-secret", { db });
  assert.equal(await other.load(), 0, "a changed SESSION_SECRET signs everyone out");
  assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 0);

  const third = createSessions("the-secret", { db });
  const c3 = third.create({ token: "t2", user }, 60000);
  for (let i = 0; i < 50 && (await db.query("SELECT 1 FROM sessions")).rowCount === 0; i++) await new Promise((r) => setTimeout(r, 50));
  third.destroy(third.fromRequest({ headers: { cookie: `pullora_sid=${c3}` } }).id);
  for (let i = 0; i < 50 && (await db.query("SELECT 1 FROM sessions")).rowCount > 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 0);
  await db.query("INSERT INTO sessions (id, github_id, token_enc, expires_at) VALUES ('old', 424242, 'x', now() - interval '1 day')");
  assert.equal(await createSessions("the-secret", { db }).load(), 0);
});

// The same checks run on the memory version and on the database version.
const worlds = [["memory", () => ({ store: createStore(), prefs: createMemoryPrefs() }), false], ["database", () => ({ store: createDbStore(db), prefs: createDbPrefs(db) }), skip]];
for (const [name, make, skipThis] of worlds) {
  test(`${name}: webhook, dashboard, review pages and switches work together`, { skip: skipThis }, async () => {
    process.env.GITHUB_WEBHOOK_SECRET = "whsec";
    const fetchImpl = async (url) => {
      const p = new URL(url).pathname;
      if (p === "/user/installations") return json({ installations: [{ id: 7 }] });
      return json({ repositories: [{ id: 1, name: "a", full_name: "saniya/a", private: false, language: "JS", stargazers_count: 0, owner: { login: "saniya" } }] });
    };
    const { store, prefs } = make();
    const app = await startApp({ store, prefs, fetchImpl, user: { id: 424242, login: "saniya" } });
    const get = (p) => fetch(app.base + p, { headers: { Cookie: app.cookie } }).then((r) => r.json());
    const put = (body, headers = { "X-Requested-With": "pullora" }) =>
      fetch(app.base + "/api/prefs/auto-review", { method: "PUT", headers: { Cookie: app.cookie, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    try {
      await send(app.base, "pull_request", { action: "opened", repository, pull_request });
      assert.deepEqual(await get("/api/dashboard"), { repositories: 1, reviewedThisWeek: 0, serious: 0, waiting: 1, recent: [] });

      const comment = inline("created", { body: "⚠️ **Major** · Functional Correctness\n\n**Stop before scores.length.** More text." });
      await send(app.base, "pull_request_review_comment", comment);
      await send(app.base, "pull_request_review_comment", { ...comment, repository: { full_name: "other/secret" } });
      const dash = await get("/api/dashboard");
      assert.deepEqual([dash.repositories, dash.reviewedThisWeek, dash.serious, dash.waiting, dash.recent.length], [1, 1, 1, 0, 1]);
      assert.equal(dash.recent[0].title, "Add users");
      assert.deepEqual((await get("/api/reviews")).reviews.map((r) => r.repo), ["saniya/a"]);

      const item = (await get("/api/reviews/saniya/a/1")).items[0];
      assert.deepEqual([item.finding.severity, item.finding.category, item.finding.title], ["Major", "Functional Correctness", "Stop before scores.length."]);

      assert.equal((await put({ repoId: 1, enabled: true }, {})).status, 403);
      assert.equal((await put({ repoId: "1", enabled: true })).status, 400);
      assert.equal((await put({ repoId: 999, enabled: true })).status, 404);
      assert.equal((await put({ repoId: 1, enabled: false })).status, 200);
      assert.deepEqual((await get("/api/prefs")).autoReview, { 1: false });
      await put({ repoId: 1, enabled: true });
      assert.deepEqual((await get("/api/prefs")).autoReview, { 1: true });
      assert.equal((await fetch(app.base + "/api/dashboard")).status, 401);
    } finally { app.close(); }
  });
}

test("a dropped database connection does not crash the server", { skip }, async () => {
  const mine = createDb(URL_);
  await mine.query("SELECT 1");
  await db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database() AND usename = current_user`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await mine.query("SELECT 1 AS ok")).rows[0].ok, 1);
  await mine.close();
});

test("database trouble gives a short error, not a crash or a stack trace", async () => {
  process.env.GITHUB_WEBHOOK_SECRET = "whsec";
  const broken = new Proxy({}, { get: () => async () => { throw new Error("database is down at /secret/path.js:1"); } });
  const fetchImpl = async (url) => json(new URL(url).pathname === "/user/installations" ? { installations: [{ id: 7 }] } : { repositories: [] });
  const app = await startApp({ store: broken, fetchImpl });
  try {
    const hook = await send(app.base, "pull_request_review_comment", inline("created"));
    assert.equal(hook.status, 500);
    const res = await fetch(app.base + "/api/dashboard", { headers: { Cookie: app.cookie } });
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.match(text, /Something went wrong/);
    assert.ok(!text.includes("/secret/path.js"));
    assert.equal((await fetch(app.base + "/api/health")).status, 200);
  } finally { app.close(); }
});

const chatKinds = [["memory", () => createMemoryChats(), false], ["database", () => createDbChats(db), skip]];
for (const [name, make, skipThis] of chatKinds) {
  test(`${name} chats: saved per person, pull request and finding`, { skip: skipThis }, async () => {
    const chats = make();
    const user = name === "memory" ? 11 : 777001; // a new person each time, so tests never meet old data
    const repo = `Chat/${name}-${Date.now()}`;
    assert.deepEqual(await chats.load(user, repo, 1, 5), []);
    await chats.append(user, "sam", repo, 1, 5, [{ role: "user", content: "q1" }, { role: "assistant", content: "a1" }]);
    await chats.append(user, "sam", repo.toUpperCase(), 1, 5, [{ role: "user", content: "q2" }, { role: "assistant", content: "a2" }]);
    assert.deepEqual((await chats.load(user, repo, 1, 5)).map((m) => m.content), ["q1", "a1", "q2", "a2"]);
    assert.deepEqual(await chats.load(user, repo, 1, 6), [], "another finding");
    assert.deepEqual(await chats.load(user, repo, 2, 5), [], "another pull request");
    assert.deepEqual(await chats.load(user + 1, repo, 1, 5), [], "another person");
    await chats.append(user, "sam", repo, 1, 0, [{ role: "user", content: "x".repeat(9000) }, { role: "assistant", content: "ok" }]);
    assert.equal((await chats.load(user, repo, 1, 0))[0].content.length, 4000);
    for (let i = 0; i < 110; i++) await chats.append(user, "sam", repo, 3, 1, [{ role: "user", content: `q${i}` }, { role: "assistant", content: `a${i}` }]);
    const long = await chats.load(user, repo, 3, 1);
    assert.equal(long.length, 40, "only the latest messages are sent back");
    assert.equal(long.at(-1).content, "a109");
    await chats.clear(user, repo, 1, 5);
    assert.deepEqual(await chats.load(user, repo, 1, 5), []);
    assert.equal((await chats.load(user, repo, 1, 0)).length, 2, "other conversations stay");
  });
}
