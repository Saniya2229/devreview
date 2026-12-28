import pg from "pg";

const MIGRATIONS = [
  {
    id: "001_init",
    sql: `
      CREATE TABLE users (
        github_id bigint PRIMARY KEY, login text NOT NULL, avatar_url text,
        created_at timestamptz NOT NULL DEFAULT now(), last_login timestamptz NOT NULL DEFAULT now());
      CREATE TABLE sessions (
        id text PRIMARY KEY, github_id bigint NOT NULL REFERENCES users(github_id) ON DELETE CASCADE,
        token_enc text NOT NULL, expires_at timestamptz NOT NULL);
      CREATE INDEX sessions_expires_idx ON sessions (expires_at);
      CREATE TABLE repo_settings (
        github_id bigint NOT NULL REFERENCES users(github_id) ON DELETE CASCADE, repo_id bigint NOT NULL,
        auto_review boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (github_id, repo_id));
      CREATE TABLE pull_requests (
        id bigserial PRIMARY KEY, repo text NOT NULL, repo_lc text GENERATED ALWAYS AS (lower(repo)) STORED,
        number integer NOT NULL, title text, author text, state text, url text, head_sha text,
        updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (repo_lc, number));
      CREATE TABLE review_items (
        id bigserial PRIMARY KEY, pr_id bigint NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('inline', 'review', 'summary')), gh_id bigint NOT NULL,
        body text NOT NULL DEFAULT '', url text, path text, line integer, review_state text,
        created_at timestamptz, updated_at timestamptz, UNIQUE (pr_id, kind, gh_id));
    `,
  },
  {
    id: "002_chat_messages",
    sql: `
      CREATE TABLE chat_messages (
        id bigserial PRIMARY KEY, github_id bigint NOT NULL REFERENCES users(github_id) ON DELETE CASCADE,
        repo_lc text NOT NULL, pr_number integer NOT NULL, finding_id bigint NOT NULL DEFAULT 0,
        role text NOT NULL CHECK (role IN ('user', 'assistant')), content text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX chat_messages_lookup ON chat_messages (github_id, repo_lc, pr_number, finding_id, id);
    `,
  },
  {
    id: "003_posted_replies",
    sql: `
      CREATE TABLE posted_replies (
        id bigserial PRIMARY KEY, github_id bigint NOT NULL REFERENCES users(github_id) ON DELETE CASCADE,
        repo_lc text NOT NULL, pr_number integer NOT NULL, comment_id bigint NOT NULL, body text NOT NULL,
        reply_id bigint, url text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX posted_replies_lookup ON posted_replies (github_id, repo_lc, pr_number, comment_id);
    `,
  },
];

// Neon gives "sslmode=require". Newer pg versions warn about that word, so say what it means.
export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    if (["require", "prefer", "verify-ca"].includes(u.searchParams.get("sslmode"))) u.searchParams.set("sslmode", "verify-full");
    return u.toString();
  } catch {
    throw new Error("DATABASE_URL is not a valid link. Copy the full connection string from Neon.");
  }
}

export function createDb(url) {
  const pool = new pg.Pool({
    connectionString: normalizeUrl(url),
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 20000, // a sleeping Neon database needs a few seconds to wake up
    keepAlive: true,
  });
  // Without this, a dropped idle connection would crash the whole server.
  pool.on("error", (error) => console.error("[db] idle connection dropped:", error.message));
  return {
    query: (text, params) => pool.query(text, params),
    // BEGIN and COMMIT must run on the same connection, so a transaction borrows one.
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work((text, params) => client.query(text, params));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function migrate(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query(`SELECT id FROM schema_migrations`)).rows.map((r) => r.id));
  const applied = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.tx(async (q) => {
      await q(m.sql);
      await q(`INSERT INTO schema_migrations (id) VALUES ($1)`, [m.id]);
    });
    applied.push(m.id);
  }
  return applied;
}

export function explainDbError(error) {
  const text = `${error.code ?? ""} ${error.message ?? ""}`;
  if (/28P01|password authentication/i.test(text)) return "The password in DATABASE_URL is wrong. Copy the connection string again from Neon.";
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return "The host name in DATABASE_URL was not found. Check the link, and your internet.";
  if (/ETIMEDOUT|timeout|ECONNREFUSED/i.test(text)) return "The database did not answer in time. Check your internet and try again.";
  if (/3D000|does not exist/i.test(text)) return "The database name in DATABASE_URL does not exist.";
  return error.message;
}
