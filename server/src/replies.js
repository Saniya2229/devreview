// A record of every reply that was really posted to GitHub. It stops the same reply
// being posted twice and keeps a trail of what was sent on a person's behalf.
const same = (userId, repo, number, commentId, body) => `${userId}|${repo.toLowerCase()}|${number}|${commentId}|${body}`;

export function createMemoryReplies() {
  const all = new Map();
  return {
    async find(userId, repo, number, commentId, body) {
      const hit = all.get(same(userId, repo, number, commentId, body));
      return hit ? { id: hit.id, url: hit.url } : null;
    },
    async record(userId, login, repo, number, commentId, body, posted) {
      all.set(same(userId, repo, number, commentId, body), { id: posted.id, url: posted.url, at: Date.now() });
    },
    async count(userId, sinceMs) {
      return [...all.entries()].filter(([k, v]) => k.startsWith(`${userId}|`) && v.at >= Date.now() - sinceMs).length;
    },
  };
}

export function createDbReplies(db) {
  return {
    async find(userId, repo, number, commentId, body) {
      const { rows } = await db.query(
        `SELECT reply_id, url FROM posted_replies WHERE github_id = $1 AND repo_lc = lower($2) AND pr_number = $3 AND comment_id = $4 AND body = $5 ORDER BY id DESC LIMIT 1`,
        [userId, repo, number, commentId, body],
      );
      return rows[0] ? { id: rows[0].reply_id === null ? null : Number(rows[0].reply_id), url: rows[0].url } : null;
    },
    async record(userId, login, repo, number, commentId, body, posted) {
      await db.query(`INSERT INTO users (github_id, login) VALUES ($1, $2) ON CONFLICT (github_id) DO NOTHING`, [userId, login]);
      await db.query(
        `INSERT INTO posted_replies (github_id, repo_lc, pr_number, comment_id, body, reply_id, url) VALUES ($1, lower($2), $3, $4, $5, $6, $7)`,
        [userId, repo, number, commentId, body, posted.id ?? null, posted.url ?? null],
      );
    },
    async count(userId, sinceMs) {
      const { rows } = await db.query(`SELECT count(*) AS n FROM posted_replies WHERE github_id = $1 AND created_at > now() - ($2 * interval '1 millisecond')`, [userId, sinceMs]);
      return Number(rows[0].n);
    },
  };
}
