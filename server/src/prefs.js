// Remembers each person's "Auto review" switches.
export function createMemoryPrefs() {
  const all = new Map();
  return {
    async get(userId) { return Object.fromEntries(all.get(userId) ?? []); },
    async set(userId, login, repoId, enabled) {
      if (!all.has(userId)) all.set(userId, new Map());
      all.get(userId).set(repoId, enabled);
    },
  };
}

export function createDbPrefs(db) {
  return {
    async get(userId) {
      const { rows } = await db.query(`SELECT repo_id, auto_review FROM repo_settings WHERE github_id = $1`, [userId]);
      return Object.fromEntries(rows.map((r) => [r.repo_id, r.auto_review]));
    },
    async set(userId, login, repoId, enabled) {
      await db.query(`INSERT INTO users (github_id, login) VALUES ($1, $2) ON CONFLICT (github_id) DO NOTHING`, [userId, login]);
      await db.query(
        `INSERT INTO repo_settings (github_id, repo_id, auto_review) VALUES ($1, $2, $3)
         ON CONFLICT (github_id, repo_id) DO UPDATE SET auto_review = EXCLUDED.auto_review, updated_at = now()`,
        [userId, repoId, enabled],
      );
    },
  };
}
