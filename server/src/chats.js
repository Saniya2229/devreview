const MAX_KEPT = 200;
const MAX_SENT = 40;
const clip = (role, text) => String(text ?? "").slice(0, role === "user" ? 4000 : 20000);
const memKey = (userId, repo, number, findingId) => `${userId}|${repo.toLowerCase()}|${number}|${findingId}`;

// One conversation = one person + one pull request + one finding (0 = the whole pull request).
export function createMemoryChats() {
  const all = new Map();
  return {
    async load(userId, repo, number, findingId) {
      return (all.get(memKey(userId, repo, number, findingId)) ?? []).slice(-MAX_SENT).map(({ role, content }) => ({ role, content }));
    },
    async append(userId, login, repo, number, findingId, messages) {
      const key = memKey(userId, repo, number, findingId);
      all.set(key, [...(all.get(key) ?? []), ...messages.map((m) => ({ role: m.role, content: clip(m.role, m.content) }))].slice(-MAX_KEPT));
    },
    async clear(userId, repo, number, findingId) { all.delete(memKey(userId, repo, number, findingId)); },
  };
}

export function createDbChats(db) {
  return {
    async load(userId, repo, number, findingId) {
      const { rows } = await db.query(
        `SELECT role, content FROM (
           SELECT id, role, content FROM chat_messages
           WHERE github_id = $1 AND repo_lc = lower($2) AND pr_number = $3 AND finding_id = $4 ORDER BY id DESC LIMIT ${MAX_SENT}
         ) recent ORDER BY id`,
        [userId, repo, number, findingId],
      );
      return rows;
    },
    async append(userId, login, repo, number, findingId, messages) {
      await db.query(`INSERT INTO users (github_id, login) VALUES ($1, $2) ON CONFLICT (github_id) DO NOTHING`, [userId, login]);
      const values = messages.map((_, i) => `($1, lower($2), $3, $4, $${5 + i * 2}, $${6 + i * 2})`).join(", ");
      await db.query(
        `INSERT INTO chat_messages (github_id, repo_lc, pr_number, finding_id, role, content) VALUES ${values}`,
        [userId, repo, number, findingId, ...messages.flatMap((m) => [m.role, clip(m.role, m.content)])],
      );
      await db.query(
        `DELETE FROM chat_messages WHERE github_id = $1 AND repo_lc = lower($2) AND pr_number = $3 AND finding_id = $4
           AND id NOT IN (SELECT id FROM chat_messages WHERE github_id = $1 AND repo_lc = lower($2) AND pr_number = $3 AND finding_id = $4 ORDER BY id DESC LIMIT ${MAX_KEPT})`,
        [userId, repo, number, findingId],
      );
    },
    async clear(userId, repo, number, findingId) {
      await db.query(`DELETE FROM chat_messages WHERE github_id = $1 AND repo_lc = lower($2) AND pr_number = $3 AND finding_id = $4`, [userId, repo, number, findingId]);
    },
  };
}
