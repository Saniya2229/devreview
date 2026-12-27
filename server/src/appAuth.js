import { createPrivateKey, createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appReady } from "./config.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)); // the devreview folder
const API = "https://api.github.com";

export function loadPrivateKey(env = process.env, root = ROOT) {
  let pem = env.GITHUB_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!pem && env.GITHUB_PRIVATE_KEY_PATH) {
    const file = path.resolve(root, env.GITHUB_PRIVATE_KEY_PATH);
    try { pem = readFileSync(file, "utf8"); } catch { throw new Error(`Private key file not found: ${file}`); }
  }
  if (!pem) throw new Error("No private key. Set GITHUB_PRIVATE_KEY_PATH in .env");
  try { return createPrivateKey(pem); } catch { throw new Error("The private key file is not a valid .pem key. Download a new one from GitHub."); }
}

export function appJwt(appId, key, now = Math.floor(Date.now() / 1000)) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const data = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: /^\d+$/.test(appId) ? Number(appId) : appId })}`;
  return `${data}.${createSign("RSA-SHA256").update(data).sign(key, "base64url")}`;
}

export function createAppAuth({ fetchImpl = fetch, env = process.env } = {}) {
  const tokens = new Map();

  async function call(path, token, method = "GET") {
    const res = await fetchImpl(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "pullora" },
    });
    if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status} for ${method} ${path.split("?")[0]}`), { status: res.status });
    return res.json();
  }
  async function text(path, token, accept = "application/vnd.github.raw+json") {
    const res = await fetchImpl(API + path, {
      headers: { Authorization: `Bearer ${token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "pullora" },
    });
    if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status} for GET ${path.split("?")[0]}`), { status: res.status });
    return res.text();
  }
  const asApp = (path, method) => call(path, appJwt(String(env.GITHUB_APP_ID), loadPrivateKey(env)), method);

  return {
    isConfigured: () => appReady(env),
    asApp,
    request: call,
    text,
    async pages(path, token, maxPages = 5) {
      const all = [];
      for (let page = 1; page <= maxPages; page++) {
        const items = await call(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`, token);
        all.push(...items);
        if (items.length < 100) break;
      }
      return all;
    },
    async installationToken(fullName) {
      let install;
      try { install = await asApp(`/repos/${fullName}/installation`); } catch (e) {
        if (e.status === 404) throw new Error(`The Pullora app is not installed on ${fullName}.`);
        throw e;
      }
      const cached = tokens.get(install.id);
      if (cached && cached.expires > Date.now() + 60000) return cached.token;
      const data = await asApp(`/app/installations/${install.id}/access_tokens`, "POST");
      tokens.set(install.id, { token: data.token, expires: Date.parse(data.expires_at) });
      return data.token;
    },
  };
}
