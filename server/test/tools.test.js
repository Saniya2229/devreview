import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createAppAuth } from "../src/appAuth.js";
import { createStore } from "../src/store.js";
import { createTools, safePath } from "../src/tools.js";
import { json } from "./helpers.js";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" });
const FILE = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
const text = (body, status = 200) => new Response(body, { status });

function setup({ files = { "src/a.js": FILE }, pulls = [], headSha = "abc123", configured = true } = {}) {
  const log = [];
  const fetchImpl = async (url, options = {}) => {
    const u = new URL(url), p = u.pathname;
    log.push(`${options.method ?? "GET"} ${p}${u.search}`);
    if (p === "/repos/saniya/a/installation") return json({ id: 9 });
    if (p === "/app/installations/9/access_tokens") return json({ token: "inst", expires_at: new Date(Date.now() + 3.6e6).toISOString() });
    assert.equal(options.headers.Authorization, "Bearer inst");
    if (p === "/repos/saniya/a/pulls/1") return json({ head: { sha: "fromgithub" } });
    if (p === "/repos/saniya/a/pulls/1/files") return u.searchParams.get("page") === "1" ? json(pulls) : json([]);
    const m = p.match(/^\/repos\/saniya\/a\/contents\/(.+)$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (name === "forbidden.js") return text("no", 403);
      return name in files ? text(files[name]) : text("missing", 404);
    }
    throw new Error("unexpected " + p);
  };
  const env = configured ? { GITHUB_APP_ID: "1", GITHUB_PRIVATE_KEY: pem } : {};
  const store = createStore();
  const appAuth = createAppAuth({ fetchImpl, env });
  return { log, store, tools: createTools({ appAuth, store, repo: "saniya/a", number: 1, repoSet: new Set(["saniya/a"]) }), seed: () => store.upsertPr("saniya/a", 1, { headSha, title: "T" }) };
}

test("only normal file paths are allowed", () => {
  for (const bad of ["../.env", "/etc/passwd", "a/../b", "a//b", "a\\b", "", "./a", "a/", "x".repeat(301), 5, null, "a\0b"]) assert.equal(safePath(bad), null, String(bad));
  assert.equal(safePath("src/users.js"), "src/users.js");
});

test("readFile returns numbered lines and keeps inside the file", async () => {
  const s = setup();
  await s.seed();
  const out = await s.tools.run("readFile", { path: "src/a.js", from: 5, to: 7 });
  assert.equal(out, "src/a.js, lines 5 to 7 of 60:\n5: line 5\n6: line 6\n7: line 7");
  assert.match(await s.tools.run("readFile", { path: "src/a.js" }), /lines 1 to 40 of 60/);
  assert.match(await s.tools.run("readFile", { path: "src/a.js", from: 55, to: 999 }), /lines 55 to 60 of 60/);
  assert.match(await s.tools.run("readFile", { path: "src/a.js", from: 1, to: 500 }), /lines 1 to 120 of 60|lines 1 to 60 of 60/);
  assert.match(await s.tools.run("readFile", { path: "src/a.js", from: 99 }), /^ERROR: the file has only 60 lines/);
  assert.ok(s.log.some((l) => l.includes("ref=abc123")), "reads the pull request's own version");
  assert.equal(s.log.filter((l) => l.includes("/access_tokens")).length, 1, "one installation token is reused");
});

test("readFile problems come back as plain ERROR text", async () => {
  const s = setup({ files: { "bin.dat": "ab\u0000cd", "big.txt": "x".repeat(400001) } });
  await s.seed();
  assert.match(await s.tools.run("readFile", { path: "../.env" }), /^ERROR: that file path is not allowed/);
  assert.match(await s.tools.run("readFile", { path: "nope.js" }), /^ERROR: not found on GitHub/);
  assert.match(await s.tools.run("readFile", { path: "forbidden.js" }), /Contents permission/);
  assert.match(await s.tools.run("readFile", { path: "bin.dat" }), /binary/);
  assert.match(await s.tools.run("readFile", { path: "big.txt" }), /too big/);
  assert.match(await s.tools.run("nothing", {}), /^ERROR: there is no tool called nothing/);
  assert.match(await s.tools.run("readFile", "not an object"), /^ERROR: that file path is not allowed/);
  const off = setup({ configured: false });
  assert.match(await off.tools.run("readFile", { path: "src/a.js" }), /App ID and private key are not set/);
});

test("the head commit is looked up on GitHub when it was not saved", async () => {
  const s = setup();
  await s.store.upsertPr("saniya/a", 1, { title: "no sha" });
  await s.tools.run("readFile", { path: "src/a.js", from: 1, to: 2 });
  assert.ok(s.log.some((l) => l.includes("ref=fromgithub")));
});

test("getFileDiff shows the changes of one file", async () => {
  const pulls = [{ filename: "src/a.js", status: "modified", additions: 2, deletions: 1, patch: "@@ -1 +1,2 @@\n-a\n+b\n+c" }, { filename: "img.png", status: "added", additions: 0, deletions: 0 }, { filename: "long.js", status: "added", additions: 9, deletions: 0, patch: "x".repeat(20000) }];
  const s = setup({ pulls });
  await s.seed();
  assert.match(await s.tools.run("getFileDiff", { path: "src/a.js" }), /^src\/a\.js \(modified, \+2 -1\):\n@@ -1 \+1,2 @@/);
  assert.match(await s.tools.run("getFileDiff", { path: "img.png" }), /no text changes/);
  assert.match(await s.tools.run("getFileDiff", { path: "other.js" }), /does not change other\.js\. Changed files: src\/a\.js, img\.png, long\.js/);
  const long = await s.tools.run("getFileDiff", { path: "long.js" });
  assert.ok(long.length < 12100 && long.endsWith("(cut)"));
  assert.match(await s.tools.run("getFileDiff", { path: "../x" }), /not allowed/);
});

test("finding and review lists only come from saved data of the right repositories", async () => {
  const s = setup();
  await s.store.upsertItem("saniya/a", 1, "inline", { id: 1, body: "⚠️ **Major** · Correctness\n\n**Stop early.**", path: "a.js", line: 3 }, { title: "T", state: "open" });
  await s.store.upsertItem("saniya/a", 1, "review", { id: 2, body: "sum" });
  await s.store.upsertItem("other/secret", 4, "inline", { id: 3, body: "x" }, { title: "Hidden" });
  assert.deepEqual(JSON.parse(await s.tools.run("listFindings", {})), [{ severity: "Major", title: "Stop early.", path: "a.js", line: 3 }]);
  const reviews = JSON.parse(await s.tools.run("listReviews", {}));
  assert.deepEqual(reviews.map((r) => r.repo), ["saniya/a"]);
  assert.deepEqual([reviews[0].findings, reviews[0].serious], [1, 1]);
  const empty = createTools({ appAuth: {}, store: s.store, repo: "saniya/a", number: 77, repoSet: new Set() });
  assert.equal(await empty.run("listFindings", {}), "[]");
});
