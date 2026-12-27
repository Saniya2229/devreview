import { createHmac } from "node:crypto";
import { createApp } from "../src/app.js";
import { createSessions } from "../src/sessions.js";
import { createStore } from "../src/store.js";

export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
export const sign = (secret, text) => "sha256=" + createHmac("sha256", secret).update(text).digest("hex");

export async function startApp({ user = { login: "saniya" }, ...options } = {}) {
  const store = options.store ?? createStore();
  const sessions = createSessions("test");
  const server = createApp({ ...options, store, sessions }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = `pullora_sid=${sessions.create({ token: "tok", user }, 60000)}`;
  return { base, store, sessions, cookie, close: () => server.close() };
}

export function send(base, event, payload, { secret = "whsec", raw, id = "d1", signWith = secret } = {}) {
  const text = raw ?? JSON.stringify(payload);
  const headers = { "Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": id };
  if (signWith) headers["X-Hub-Signature-256"] = sign(signWith, text);
  return fetch(`${base}/webhooks/github`, { method: "POST", headers, body: text });
}

export const bot = { login: "coderabbitai[bot]", type: "Bot" };
export const human = { login: "saniya", type: "User" };
export const repository = { full_name: "saniya/a" };
export const pull_request = { number: 1, title: "Add users", user: human, html_url: "https://github.com/saniya/a/pull/1", state: "open", merged: false, head: { sha: "abc" } };
export const inline = (action, { id = 11, body = "Use < not <=", user = bot } = {}) => ({
  action, repository, pull_request,
  comment: { id, body, user, path: "users.js", line: 19, html_url: "https://github.com/c/11", created_at: "2026-12-24T10:00:00Z", updated_at: "2026-12-24T10:01:00Z" },
});
export const summaryComment = (action, { pr = true, user = bot } = {}) => ({
  action, repository,
  issue: { number: 1, title: "Add users", html_url: "https://github.com/saniya/a/issues/1", ...(pr ? { pull_request: { html_url: "https://github.com/saniya/a/pull/1" } } : {}) },
  comment: { id: 21, body: "Walkthrough", user, html_url: "https://github.com/c/21", created_at: "2026-12-24T10:00:00Z", updated_at: "2026-12-24T10:00:00Z" },
});

// A pretend GitHub that says which repositories the signed-in person can see.
export const githubFetch = (names = ["saniya/a"]) => async (url) => {
  const p = new URL(url).pathname;
  if (p === "/user/installations") return json({ installations: [{ id: 7 }] });
  return json({ repositories: names.map((full_name, i) => ({ id: i + 1, name: full_name.split("/")[1], full_name, private: false, language: "JS", stargazers_count: 0, owner: { login: full_name.split("/")[0] } })) });
};
