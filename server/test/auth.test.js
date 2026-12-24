import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createSessions } from "../src/sessions.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const repo = (id, name, extra = {}) => ({ id, name, full_name: `saniya/${name}`, private: false, language: "JavaScript", stargazers_count: 0, owner: { login: "saniya" }, ...extra });

function fakeGithub(calls, { repos = [repo(1, "a"), repo(2, "b", { private: true })], repoStatus = 200 } = {}) {
  return async (url, options = {}) => {
    const u = new URL(url);
    calls.push(`${options.method ?? "GET"} ${u.pathname}`);
    if (u.pathname === "/login/oauth/access_token") return json({ access_token: "tok", expires_in: 28800 });
    if (u.pathname === "/user") return json({ id: 5, login: "saniya", avatar_url: "https://x/a.png" });
    assert.equal(options.headers.Authorization, "Bearer tok");
    if (u.pathname === "/user/installations") return json({ installations: [{ id: 7 }] });
    if (repoStatus !== 200) return json({}, repoStatus);
    return json({ repositories: repos });
  };
}

async function start(options = {}) {
  process.env.GITHUB_CLIENT_ID = "cid";
  process.env.GITHUB_CLIENT_SECRET = "secret";
  process.env.GITHUB_APP_SLUG = "pullora-app";
  const calls = [];
  const server = createApp({ fetchImpl: fakeGithub(calls, options), sessions: createSessions("test") }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, cookie) => fetch(base + path, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });
  const pick = (res, name) => res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith(name + "="));
  async function login() {
    const start = await get("/auth/github");
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    const done = await get(`/auth/github/callback?code=abc&state=${state}`, pick(start, "pullora_state"));
    return { start, done, session: pick(done, "pullora_sid") };
  }
  return { base, get, login, calls, close: () => server.close() };
}

test("sign in, repositories and sign out", async () => {
  const s = await start();
  try {
    const { start: first, done, session } = await s.login();
    const authorize = new URL(first.headers.get("location"));
    assert.equal(authorize.origin + authorize.pathname, "https://github.com/login/oauth/authorize");
    assert.equal(authorize.searchParams.get("redirect_uri"), "http://localhost:5173/auth/github/callback");
    assert.equal(done.headers.get("location"), "/#/repos");
    assert.ok(done.headers.getSetCookie().some((c) => c.includes("HttpOnly") && c.includes("SameSite=Lax")));

    assert.equal((await (await s.get("/api/me")).json()).user, null);
    assert.equal((await (await s.get("/api/me", session)).json()).user.login, "saniya");

    const data = await (await s.get("/api/repos", session)).json();
    assert.deepEqual(data.repos.map((r) => [r.name, r.private]), [["a", false], ["b", true]]);
    assert.equal(data.installUrl, "https://github.com/apps/pullora-app/installations/new");

    const noHeader = await fetch(s.base + "/auth/logout", { method: "POST", headers: { Cookie: session } });
    assert.equal(noHeader.status, 403);
    const out = await fetch(s.base + "/auth/logout", { method: "POST", headers: { Cookie: session, "X-Requested-With": "pullora" } });
    assert.equal(out.status, 204);
    assert.equal((await (await s.get("/api/me", session)).json()).user, null);
  } finally { s.close(); }
});

test("rejects a wrong state, a tampered cookie and a missing login", async () => {
  const s = await start();
  try {
    const bad = await s.get("/auth/github/callback?code=abc&state=nope", "pullora_state=other");
    assert.equal(bad.headers.get("location"), "/?error=state#/login");
    assert.equal((await s.get("/auth/github/callback?error=access_denied")).headers.get("location"), "/?error=denied#/login");
    const { session } = await s.login();
    assert.equal((await (await s.get("/api/me", session.slice(0, -2) + "xx")).json()).user, null);
    assert.equal((await fetch(s.base + "/agent", { method: "POST" })).status, 401);
    assert.ok(!s.calls.some((c) => c.includes("/user/installations")));
  } finally { s.close(); }
});

test("an expired GitHub login ends the session", async () => {
  const s = await start({ repoStatus: 401 });
  try {
    const { session } = await s.login();
    assert.equal((await s.get("/api/repos", session)).status, 401);
    assert.equal((await (await s.get("/api/me", session)).json()).user, null);
  } finally { s.close(); }
});

test("asks for setup when the GitHub App is missing", async () => {
  const s = await start();
  delete process.env.GITHUB_CLIENT_ID;
  try {
    assert.equal((await s.get("/auth/github")).headers.get("location"), "/?error=config#/login");
    assert.equal((await (await s.get("/api/health")).json()).githubConfigured, false);
  } finally { s.close(); }
});
