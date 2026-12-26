import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { bodyForms } from "../src/webhooks.js";
import { bot, human, inline, pull_request, repository, send, startApp, summaryComment } from "./helpers.js";

const mine = new Set(["saniya/a"]);
let app;
before(async () => { process.env.GITHUB_WEBHOOK_SECRET = "whsec"; app = await startApp(); });
after(() => { app.close(); delete process.env.GITHUB_WEBHOOK_SECRET; });
const detail = async () => app.store.get("saniya/a", 1);

test("ping and signature checks", async () => {
  assert.equal((await send(app.base, "ping", { zen: "ok" })).status, 200);
  assert.equal((await send(app.base, "ping", {}, { signWith: "wrong-secret" })).status, 401);
  assert.equal((await send(app.base, "ping", {}, { signWith: null })).status, 401);
  const none = await fetch(`${app.base}/webhooks/github`, { method: "POST", body: "{}" });
  assert.equal(none.status, 401);
});

test("saves CodeRabbit comments, updates them in place and removes deleted ones", async () => {
  assert.equal((await (await send(app.base, "pull_request_review_comment", inline("created"))).json()).saved, true);
  assert.equal((await detail()).counts.inline, 1);
  assert.equal((await detail()).title, "Add users");
  assert.equal((await detail()).items[0].path, "users.js");
  assert.equal((await detail()).items[0].line, 19);

  await send(app.base, "pull_request_review_comment", inline("edited", { body: "New text" }), { id: "d2" });
  await send(app.base, "pull_request_review_comment", inline("edited", { body: "New text" }), { id: "d2" }); // redelivery
  assert.equal((await detail()).counts.inline, 1);
  assert.equal((await detail()).items[0].body, "New text");

  await send(app.base, "pull_request_review_comment", inline("deleted"));
  assert.equal((await detail()).counts.inline, 0);
});

test("ignores people, other bots and plain issues", async () => {
  const human_ = await (await send(app.base, "pull_request_review_comment", inline("created", { id: 50, user: human }))).json();
  assert.equal(human_.saved, false);
  const other = await (await send(app.base, "pull_request_review_comment", inline("created", { id: 51, user: { login: "dependabot[bot]" } }))).json();
  assert.equal(other.saved, false);
  const issue = await (await send(app.base, "issue_comment", summaryComment("created", { pr: false }))).json();
  assert.equal(issue.saved, false);
  assert.equal((await send(app.base, "star", { action: "created", repository })).status, 202);
});

test("saves the summary comment, the review and the pull request", async () => {
  await send(app.base, "issue_comment", summaryComment("created"));
  await send(app.base, "pull_request_review", {
    action: "submitted", repository, pull_request,
    review: { id: 31, body: "Actionable comments posted: 3", state: "commented", user: bot, html_url: "https://github.com/r/31", submitted_at: "2026-12-24T10:02:00Z" },
  });
  await send(app.base, "pull_request", { action: "synchronize", repository, pull_request: { ...pull_request, title: "Add users v2" } });
  assert.deepEqual((await detail()).counts, { inline: 0, reviews: 1, summaries: 1 });
  assert.equal((await detail()).title, "Add users v2");
  assert.equal((await detail()).author, "saniya");
  assert.deepEqual((await app.store.list(mine)).map((p) => p.number), [1]);
  assert.deepEqual(await app.store.list(new Set(["someone/else"])), []);
});

test("accepts the rewritten JSON that the smee.io helper forwards", async () => {
  const body = "Use <details> & more";
  const original = JSON.stringify(inline("created", { id: 60, body })).replace(/[<>&]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  const rewritten = JSON.stringify(JSON.parse(original)); // what smee forwards: < > & written plainly
  assert.notEqual(original, rewritten);
  const res = await fetch(`${app.base}/webhooks/github`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-GitHub-Event": "pull_request_review_comment", "X-Hub-Signature-256": (await import("./helpers.js")).sign("whsec", original) },
    body: rewritten,
  });
  assert.equal((await res.json()).saved, true);
  assert.equal((await detail()).items.find((i) => i.id === 60).body, body);
  assert.ok(bodyForms(rewritten).includes(original));
});

test("answers 503 when the webhook secret is missing", async () => {
  delete process.env.GITHUB_WEBHOOK_SECRET;
  assert.equal((await send(app.base, "ping", {})).status, 503);
  process.env.GITHUB_WEBHOOK_SECRET = "whsec";
});
