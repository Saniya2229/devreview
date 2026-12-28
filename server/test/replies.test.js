import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpAgent } from "@ag-ui/client";
import { createDbReplies, createMemoryReplies } from "../src/replies.js";
import { createStore } from "../src/store.js";
import { createTools } from "../src/tools.js";
import { createDb } from "../src/db.js";
import { json, startApp } from "./helpers.js";

const posts = [];
let postStatus = 201;
const github = async (url, options = {}) => {
  const u = new URL(url), p = u.pathname;
  if (p === "/user/installations") return json({ installations: [{ id: 7 }] });
  if (p === "/user/installations/7/repositories") return json({ repositories: [{ id: 1, name: "a", full_name: "saniya/a", private: false, language: "JS", stargazers_count: 0, owner: { login: "saniya" } }] });
  if (options.method === "POST") {
    posts.push({ path: p, auth: options.headers.Authorization, body: JSON.parse(options.body) });
    await new Promise((r) => setTimeout(r, 40));
    return postStatus === 201 ? json({ id: 900 + posts.length, html_url: `https://github.com/saniya/a/pull/1#discussion_r${900 + posts.length}` }, 201) : json({ message: "Validation Failed" }, postStatus);
  }
  throw new Error("unexpected " + p);
};

async function setup(extra = {}) {
  const store = createStore();
  await store.upsertItem("saniya/a", 1, "inline", { id: 5, body: "⚠️ **Major** · x\n\n**Stop.**", path: "a.js", line: 1 }, { title: "T" });
  const replies = extra.replies ?? createMemoryReplies();
  const app = await startApp({ store, replies, fetchImpl: github, user: { id: 1, login: "saniya" }, ...extra });
  const send = (body, headers = { "X-Requested-With": "pullora" }) =>
    fetch(`${app.base}/api/replies`, { method: "POST", headers: { Cookie: app.cookie, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { app, send, replies, good: { repo: "saniya/a", number: 1, findingId: 5, text: "Thanks, fixed." } };
}

test("an approved reply is posted once, as the person, and recorded", async () => {
  posts.length = 0; postStatus = 201;
  const { app, send, good } = await setup();
  try {
    const first = await (await send(good)).json();
    assert.deepEqual([first.ok, first.duplicate], [true, false]);
    assert.match(first.url, /discussion_r901$/);
    assert.deepEqual(posts[0], { path: "/repos/saniya/a/pulls/1/comments/5/replies", auth: "Bearer tok", body: { body: "Thanks, fixed." } });
    const again = await (await send({ ...good, text: "  Thanks, fixed.  " })).json();
    assert.deepEqual([again.duplicate, again.url], [true, first.url]);
    assert.equal(posts.length, 1, "the same reply is never posted twice");
    await send({ ...good, text: "A different reply." });
    assert.equal(posts.length, 2);
  } finally { app.close(); }
});

test("two clicks at the same moment post only once", async () => {
  posts.length = 0;
  const { app, send, good } = await setup();
  try {
    const [a, b] = await Promise.all([send(good), send(good)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(posts.length, 1);
  } finally { app.close(); }
});

test("nothing is posted without a valid, allowed request", async () => {
  posts.length = 0;
  const { app, send, good } = await setup();
  try {
    assert.equal((await send(good, {})).status, 403, "needs the browser header");
    assert.equal((await fetch(`${app.base}/api/replies`, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "pullora" }, body: JSON.stringify(good) })).status, 401);
    for (const bad of [{ text: "" }, { text: "   " }, { text: "x".repeat(2001) }, { findingId: 0 }, { number: "1" }, { repo: "../x/y" }, { repo: "bad" }]) {
      assert.equal((await send({ ...good, ...bad })).status, 400, JSON.stringify(bad).slice(0, 30));
    }
    assert.equal((await send({ ...good, repo: "other/secret" })).status, 404, "a repository the person cannot see");
    assert.equal((await send({ ...good, findingId: 99 })).status, 404, "a comment that is not saved");
    assert.equal(posts.length, 0);
  } finally { app.close(); }
});

test("GitHub problems become clear messages, and a bad login ends the session", async () => {
  const { app, send, good } = await setup();
  try {
    for (const [status, text] of [[403, /Pull requests permission/], [404, /deleted/], [422, /Validation Failed/], [500, /Try again/]]) {
      postStatus = status;
      const res = await send({ ...good, text: "try " + status });
      assert.equal(res.status, status === 500 ? 502 : status);
      assert.match((await res.json()).error, text);
    }
    postStatus = 401;
    assert.equal((await send({ ...good, text: "late" })).status, 401);
    assert.equal((await fetch(`${app.base}/api/me`, { headers: { Cookie: app.cookie } }).then((r) => r.json())).user, null);
  } finally { postStatus = 201; app.close(); }
});

test("at most 20 replies an hour", async () => {
  posts.length = 0; postStatus = 201;
  const { app, send, good } = await setup();
  try {
    for (let i = 0; i < 20; i++) assert.equal((await send({ ...good, text: "r" + i })).status, 200);
    const res = await send({ ...good, text: "one too many" });
    assert.equal(res.status, 429);
    assert.equal(posts.length, 20);
  } finally { app.close(); }
});

test("the draftReply tool only writes a draft and checks its input", async () => {
  const mk = (findingId) => createTools({ appAuth: {}, store: createStore(), repo: "saniya/a", number: 1, repoSet: new Set(), findingId });
  assert.match(await mk(5).run("draftReply", { text: "Thanks." }), /NOT been posted/);
  assert.match(await mk(5).run("draftReply", { text: "  " }), /^ERROR: the reply text is empty/);
  assert.match(await mk(5).run("draftReply", { text: "x".repeat(2001) }), /too long/);
  assert.match(await mk(5).run("draftReply", {}), /^ERROR/);
  assert.match(await mk(0).run("draftReply", { text: "Thanks." }), /pick a finding first/);
});

test("when the agent drafts a reply, nothing is sent to GitHub", async () => {
  posts.length = 0;
  const call = { type: "calls", calls: [{ name: "draftReply", args: { text: "Thanks, I will fix this." } }], modelParts: [{ functionCall: { name: "draftReply", args: { text: "Thanks, I will fix this." } } }] };
  let round = 0;
  const model = { async *generate() { yield round++ === 0 ? call : { type: "text", delta: "Draft is ready below." }; } };
  const store = createStore();
  const app = await startApp({ model, store, fetchImpl: github, appAuth: { isConfigured: () => false }, user: { id: 1, login: "saniya" } });
  const agent = new HttpAgent({ url: `${app.base}/agent`, headers: { Cookie: app.cookie } });
  agent.addMessage({ id: "m", role: "user", content: "Draft a reply" });
  const seen = [];
  try {
    await agent.runAgent({ forwardedProps: { finding: { file: "a.js", line: 1, title: "T" }, pr: { repo: "saniya/a", number: 1, findingId: 5 } } }, {
      onToolCallEndEvent: ({ toolCallName, toolCallArgs }) => seen.push([toolCallName, toolCallArgs]),
    });
    assert.deepEqual(seen.find(([n]) => n === "draftReply"), ["draftReply", { text: "Thanks, I will fix this." }]);
    assert.equal(posts.length, 0);
  } finally { app.close(); }
});

const URL_ = process.env.TEST_DATABASE_URL;
test("the database remembers posted replies", { skip: URL_ ? false : "set TEST_DATABASE_URL to run the database tests" }, async () => {
  const db = createDb(URL_);
  try {
    const { rows } = await db.query("SELECT current_database() AS n");
    if (!/test/i.test(rows[0].n)) throw new Error("use a test database");
    const { migrate } = await import("../src/db.js");
    await migrate(db);
    const r = createDbReplies(db);
    const user = 880001, repo = `Rep/${Date.now()}`;
    assert.equal(await r.find(user, repo, 1, 5, "hi"), null);
    await r.record(user, "sam", repo, 1, 5, "hi", { id: 3100000000, url: "https://u" });
    assert.deepEqual(await r.find(user, repo.toUpperCase(), 1, 5, "hi"), { id: 3100000000, url: "https://u" });
    assert.equal(await r.find(user, repo, 1, 5, "other text"), null);
    assert.equal(await r.find(user + 1, repo, 1, 5, "hi"), null);
    assert.equal(await r.count(user, 3600000), 1);
    assert.equal(await r.count(user + 1, 3600000), 0);
  } finally { await db.close(); }
});
