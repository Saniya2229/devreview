import { appReady } from "./config.js";
import { createAppAuth, loadPrivateKey } from "./appAuth.js";
import { createDb, explainDbError } from "./db.js";

const NEEDED_EVENTS = ["pull_request", "pull_request_review", "pull_request_review_comment", "issue_comment"];

async function defaultDbCheck(env) {
  const db = createDb(env.DATABASE_URL);
  try {
    const { rows } = await db.query(`SELECT current_database() AS name, split_part(version(), ' ', 2) AS version, to_regclass('public.pull_requests') AS tables`);
    return { name: rows[0].name, version: rows[0].version, tables: Boolean(rows[0].tables) };
  } finally {
    await db.close();
  }
}

// Each check returns { ok, label, hint }. Nothing here prints secrets.
export async function runChecks({ env = process.env, fetchImpl = fetch, dbCheck = defaultDbCheck } = {}) {
  const out = [];
  const add = (ok, label, hint = "") => out.push({ ok, label, hint });
  const need = ["GEMINI_API_KEY", "GITHUB_APP_SLUG", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_APP_ID", "GITHUB_WEBHOOK_SECRET", "SMEE_URL", "DATABASE_URL", "SESSION_SECRET"];
  for (const name of need) add(Boolean(env[name]), `.env has ${name}`, `Add ${name}= to the .env file`);
  add(Boolean(env.GITHUB_PRIVATE_KEY || env.GITHUB_PRIVATE_KEY_PATH), ".env has GITHUB_PRIVATE_KEY_PATH", "Add GITHUB_PRIVATE_KEY_PATH=secrets/pullora.pem");
  if (env.DATABASE_URL) {
    try {
      const info = await dbCheck(env);
      add(true, `Database answers (PostgreSQL ${info.version}, database "${info.name}")`);
      add(info.tables, "Database tables exist", "Start the server once with: npm run server (it creates the tables)");
    } catch (e) { add(false, "Database answers", explainDbError(e)); }
  }
  if (!appReady(env)) return out;

  try { loadPrivateKey(env); add(true, "Private key file is valid"); } catch (e) { add(false, "Private key file is valid", e.message); return out; }

  const auth = createAppAuth({ fetchImpl, env });
  try {
    const app = await auth.asApp("/app");
    add(true, `GitHub accepts your App ID and key (app: ${app.name})`);
    add(!env.GITHUB_APP_SLUG || app.slug === env.GITHUB_APP_SLUG, "GITHUB_APP_SLUG matches the app", `GitHub says the slug is "${app.slug}"`);
    const missing = NEEDED_EVENTS.filter((e) => !app.events?.includes(e));
    add(missing.length === 0, "App listens to the 4 pull request events", `Tick these under Permissions & events > Subscribe to events: ${missing.join(", ")}`);
    add(app.permissions?.pull_requests === "write", "Pull requests permission is Read and write", "Set it under Permissions & events");
    add(["read", "write"].includes(app.permissions?.contents), "Contents permission lets the agent read code", "Set Contents to Read-only under Permissions & events, save, then accept the new permission at github.com/settings/installations");
  } catch (e) {
    add(false, "GitHub accepts your App ID and key", `${e.message}. Check GITHUB_APP_ID and that the .pem belongs to this app`);
    return out;
  }
  try {
    const hook = await auth.asApp("/app/hook/config");
    add(Boolean(hook.url) && hook.url === env.SMEE_URL, "Webhook URL in GitHub is the same as SMEE_URL", `GitHub has: ${hook.url || "(empty)"}`);
    add(hook.content_type === "json", "Webhook content type is JSON", `It is "${hook.content_type}"`);
  } catch (e) {
    add(false, "Webhook is set up in the app", `${e.message}. Turn on Webhook > Active and save`);
  }
  try {
    const installs = await auth.asApp("/app/installations");
    add(installs.length > 0, `App is installed on ${installs.length} account(s)`, "Click Install on GitHub in Pullora");
  } catch (e) { add(false, "App installations can be read", e.message); }
  try {
    const res = await fetchImpl(`http://127.0.0.1:${Number(env.PORT) || 4000}/api/health`);
    const health = await res.json();
    add(Boolean(health.webhookConfigured), "Local server is running and has the webhook secret", "Restart the server after editing .env");
  } catch { add(false, "Local server is running", "Start it with: npm run server"); }
  return out;
}
