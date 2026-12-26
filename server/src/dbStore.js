import { severityCounts } from "./findings.js";
import { cleanDate } from "./store.js";

const MAX_BODY = 20000;
const COUNT_KIND = { inline: "inline", review: "reviews", summary: "summaries" };

// Same methods as the memory store, but the data lives in PostgreSQL.
export function createDbStore(db) {
  async function upsertPr(repo, number, info = {}) {
    const { rows } = await db.query(
      `INSERT INTO pull_requests (repo, number, title, author, state, url, head_sha)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (repo_lc, number) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, pull_requests.title),
         author = COALESCE(EXCLUDED.author, pull_requests.author),
         state = COALESCE(EXCLUDED.state, pull_requests.state),
         url = COALESCE(EXCLUDED.url, pull_requests.url),
         head_sha = COALESCE(EXCLUDED.head_sha, pull_requests.head_sha),
         updated_at = now()
       RETURNING id`,
      [repo, number, info.title ?? null, info.author ?? null, info.state ?? null, info.url ?? null, info.headSha ?? null],
    );
    return rows[0].id;
  }

  const prSummary = (row, counts, bodies) => ({
    repo: row.repo, number: row.number, title: row.title, author: row.author, state: row.state, url: row.url,
    headSha: row.head_sha, updatedAt: row.updated_at.toISOString(), counts, severity: severityCounts(bodies),
  });

  return {
    upsertPr: async (repo, number, info) => void (await upsertPr(repo, number, info)),

    async upsertItem(repo, number, kind, item, prInfo) {
      const prId = await upsertPr(repo, number, prInfo);
      await db.query(
        `INSERT INTO review_items (pr_id, kind, gh_id, body, url, path, line, review_state, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (pr_id, kind, gh_id) DO UPDATE SET
           body = EXCLUDED.body, url = EXCLUDED.url, path = EXCLUDED.path, line = EXCLUDED.line,
           review_state = EXCLUDED.review_state, updated_at = COALESCE(EXCLUDED.updated_at, now())`,
        [prId, kind, item.id, String(item.body ?? "").slice(0, MAX_BODY), item.url ?? null, item.path ?? null,
          Number.isInteger(item.line) ? item.line : null, item.state ?? null, cleanDate(item.createdAt), cleanDate(item.updatedAt)],
      );
    },

    async removeItem(repo, number, kind, id) {
      const res = await db.query(
        `DELETE FROM review_items i USING pull_requests p
         WHERE i.pr_id = p.id AND p.repo_lc = lower($1) AND p.number = $2 AND i.kind = $3 AND i.gh_id = $4`,
        [repo, number, kind, id],
      );
      return res.rowCount > 0;
    },

    async list(repoSet) {
      const names = [...repoSet];
      if (names.length === 0) return [];
      const { rows } = await db.query(
        `SELECT p.*,
           COUNT(i.id) FILTER (WHERE i.kind = 'inline') AS inline,
           COUNT(i.id) FILTER (WHERE i.kind = 'review') AS reviews,
           COUNT(i.id) FILTER (WHERE i.kind = 'summary') AS summaries
         FROM pull_requests p LEFT JOIN review_items i ON i.pr_id = p.id
         WHERE p.repo_lc = ANY($1) GROUP BY p.id ORDER BY p.updated_at DESC LIMIT 200`,
        [names],
      );
      const bodies = new Map();
      if (rows.length) {
        const res = await db.query(`SELECT pr_id, body FROM review_items WHERE kind = 'inline' AND pr_id = ANY($1::bigint[])`, [rows.map((r) => r.id)]);
        for (const r of res.rows) bodies.set(r.pr_id, [...(bodies.get(r.pr_id) ?? []), r.body]);
      }
      return rows.map((r) => prSummary(r, { inline: Number(r.inline), reviews: Number(r.reviews), summaries: Number(r.summaries) }, bodies.get(r.id) ?? []));
    },

    async get(repo, number) {
      const { rows } = await db.query(`SELECT * FROM pull_requests WHERE repo_lc = lower($1) AND number = $2`, [repo, number]);
      if (!rows[0]) return null;
      const res = await db.query(`SELECT * FROM review_items WHERE pr_id = $1 ORDER BY created_at NULLS LAST, id`, [rows[0].id]);
      const counts = { inline: 0, reviews: 0, summaries: 0 };
      const items = res.rows.map((r) => {
        counts[COUNT_KIND[r.kind]]++;
        return {
          kind: r.kind, id: Number(r.gh_id), body: r.body, url: r.url, path: r.path, line: r.line, state: r.review_state,
          createdAt: r.created_at?.toISOString() ?? null, updatedAt: r.updated_at?.toISOString() ?? null,
        };
      });
      return { ...prSummary(rows[0], counts, items.filter((i) => i.kind === "inline").map((i) => i.body)), items };
    },
  };
}
