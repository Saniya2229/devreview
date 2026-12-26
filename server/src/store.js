import { severityCounts } from "./findings.js";

const MAX_BODY = 20000;
export const cleanDate = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

// Used for tests and when DATABASE_URL is not set: data is lost when the server restarts.
export function createStore() {
  const prs = new Map();
  const keyOf = (repo, number) => `${repo.toLowerCase()}#${number}`;

  function pr(repo, number, info = {}) {
    const key = keyOf(repo, number);
    let p = prs.get(key);
    if (!p) {
      p = { repo, number, title: null, author: null, state: null, url: null, headSha: null, updatedAt: null, items: new Map() };
      prs.set(key, p);
    }
    for (const [name, value] of Object.entries(info)) if (value != null) p[name] = value;
    p.updatedAt = new Date().toISOString();
    return p;
  }

  const summary = (p) => {
    const counts = { inline: 0, reviews: 0, summaries: 0 };
    const inlineBodies = [];
    for (const item of p.items.values()) {
      counts[{ inline: "inline", review: "reviews", summary: "summaries" }[item.kind]]++;
      if (item.kind === "inline") inlineBodies.push(item.body);
    }
    const { items, ...rest } = p;
    return { ...rest, counts, severity: severityCounts(inlineBodies) };
  };

  return {
    upsertPr: async (repo, number, info) => void pr(repo, number, info),
    async upsertItem(repo, number, kind, item, prInfo) {
      const p = pr(repo, number, prInfo);
      p.items.set(`${kind}:${item.id}`, {
        kind, id: item.id, body: String(item.body ?? "").slice(0, MAX_BODY), url: item.url ?? null, path: item.path ?? null,
        line: Number.isInteger(item.line) ? item.line : null, state: item.state ?? null,
        createdAt: cleanDate(item.createdAt), updatedAt: cleanDate(item.updatedAt),
      });
    },
    async removeItem(repo, number, kind, id) {
      const p = prs.get(keyOf(repo, number));
      return p ? p.items.delete(`${kind}:${id}`) : false;
    },
    async list(repoSet) {
      return [...prs.values()]
        .filter((p) => repoSet.has(p.repo.toLowerCase()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(summary);
    },
    async get(repo, number) {
      const p = prs.get(keyOf(repo, number));
      return p ? { ...summary(p), items: [...p.items.values()].sort((a, b) => (a.createdAt ?? "\uffff").localeCompare(b.createdAt ?? "\uffff")) } : null;
    },
  };
}
