const MAX_BODY = 20000;

// Reviews live in memory for now: restarting the server clears them.
// Phase 5 moves them to the database.
export function createStore() {
  const prs = new Map();
  const keyOf = (repo, number) => `${repo.toLowerCase()}#${number}`;

  function pr(repo, number, info = {}) {
    const key = keyOf(repo, number);
    let p = prs.get(key);
    if (!p) {
      p = { repo, number, title: null, author: null, state: null, url: null, updatedAt: null, items: new Map() };
      prs.set(key, p);
    }
    for (const [name, value] of Object.entries(info)) if (value != null) p[name] = value;
    p.updatedAt = new Date().toISOString();
    return p;
  }

  const summary = (p) => {
    const counts = { inline: 0, reviews: 0, summaries: 0 };
    for (const item of p.items.values()) counts[{ inline: "inline", review: "reviews", summary: "summaries" }[item.kind]]++;
    const { items, ...rest } = p;
    return { ...rest, counts };
  };

  return {
    upsertPr: (repo, number, info) => pr(repo, number, info),
    upsertItem(repo, number, kind, item, prInfo) {
      const p = pr(repo, number, prInfo);
      p.items.set(`${kind}:${item.id}`, { kind, ...item, body: String(item.body ?? "").slice(0, MAX_BODY) });
    },
    removeItem(repo, number, kind, id) {
      const p = prs.get(keyOf(repo, number));
      return p ? p.items.delete(`${kind}:${id}`) : false;
    },
    list(repoSet) {
      return [...prs.values()]
        .filter((p) => repoSet.has(p.repo.toLowerCase()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(summary);
    },
    get(repo, number) {
      const p = prs.get(keyOf(repo, number));
      return p ? { ...summary(p), items: [...p.items.values()].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))) } : null;
    },
  };
}
