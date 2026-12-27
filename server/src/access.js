// Which repositories may this person see? Asking GitHub every time would be slow,
// so the answer is remembered for a minute per login.
export function createAccess({ sessions, github, ttl = 60000 }) {
  const cache = new Map();
  return async function repos(req) {
    const { id, token } = req.session;
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < ttl) return hit.repos;
    try {
      const list = await github.listRepos(token);
      cache.set(id, { at: Date.now(), repos: list });
      if (cache.size > 500) cache.delete(cache.keys().next().value);
      return list;
    } catch (error) {
      if (error.status === 401) {
        sessions.destroy(id);
        throw Object.assign(new Error("session_expired"), { status: 401 });
      }
      console.error("Repo check failed:", error.message);
      throw Object.assign(new Error("Could not check your repositories on GitHub. Try again."), { status: 502 });
    }
  };
}
