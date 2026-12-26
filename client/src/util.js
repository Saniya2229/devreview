export const total = (p) => p.counts.inline + p.counts.reviews + p.counts.summaries;
export const statusOf = (p) => (total(p) > 0 ? "Done" : "Waiting for CodeRabbit");

// The small coloured label that shows how serious a pull request is.
export function tagOf(p) {
  const n = p.counts.inline;
  if (total(p) === 0) return { text: "Not started", tone: "t4" };
  if (n === 0) return { text: "Clean", tone: "t3" };
  const text = `${n} ${n === 1 ? "issue" : "issues"}`;
  return { text, tone: p.severity.critical ? "t1" : p.severity.major ? "t2" : "t3" };
}

export const reviewLink = (p) => `#/review?repo=${encodeURIComponent(p.repo)}&number=${p.number}`;
export const dateOf = (iso) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
