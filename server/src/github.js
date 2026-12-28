const API = "https://api.github.com";

export function createGithub(fetchImpl = fetch) {
  async function api(path, token) {
    const res = await fetchImpl(API + path, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "pullora",
      },
    });
    if (res.status === 401) throw Object.assign(new Error("GitHub rejected the login"), { status: 401 });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  }

  async function paged(path, token, key) {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const data = await api(`${path}?per_page=100&page=${page}`, token);
      all.push(...data[key]);
      if (data[key].length < 100) break;
    }
    return all;
  }

  return {
    async exchangeCode({ clientId, clientSecret, code, redirectUri }) {
      const res = await fetchImpl("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "pullora" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
      });
      const data = await res.json();
      if (!res.ok || data.error || !data.access_token) {
        throw new Error(data.error_description || data.error || `GitHub answered ${res.status}`);
      }
      return { token: data.access_token, expiresIn: data.expires_in };
    },

    getUser: (token) => api("/user", token),

    // Posts a reply under one of the review comments, as the signed-in person.
    async postReply(token, repo, number, commentId, body) {
      const res = await fetchImpl(`${API}/repos/${repo}/pulls/${number}/comments/${commentId}/replies`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "pullora", "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) {
        const detail = await res.json().then((d) => String(d.message ?? ""), () => "");
        throw Object.assign(new Error(`GitHub answered ${res.status}`), { status: res.status, detail });
      }
      const data = await res.json();
      return { id: data.id, url: data.html_url };
    },

    // Only repositories where the app is installed AND this user has access.
    async listRepos(token) {
      const repos = new Map();
      for (const install of await paged("/user/installations", token, "installations")) {
        for (const r of await paged(`/user/installations/${install.id}/repositories`, token, "repositories")) {
          repos.set(r.id, {
            id: r.id,
            name: r.name,
            owner: r.owner.login,
            fullName: r.full_name,
            private: Boolean(r.private),
            language: r.language ?? null,
            stars: r.stargazers_count ?? 0,
          });
        }
      }
      return [...repos.values()];
    },
  };
}
