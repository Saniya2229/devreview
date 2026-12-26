// Turns a CodeRabbit comment into a small "finding": severity, category, title, short text.
const EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D]/gu;
const SEVERITY = { critical: "Critical", major: "Major", minor: "Minor", trivial: "Nitpick", nitpick: "Nitpick" };

const clean = (s) => s.replace(EMOJI, "").replace(/[*_`>#]/g, "").replace(/\s+/g, " ").trim();
const plain = (body) =>
  String(body ?? "")
    .replace(/<details[\s\S]*?<\/details>/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
const cut = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");

export function parseComment(body) {
  const text = plain(body);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const header = lines[0] ?? "";
  // _Critical_ and **Major** are wrapped in markdown marks, which would hide the word boundary
  const word = /\b(critical|major|minor|trivial|nitpick)\b/i.exec(text.slice(0, 300).replace(/[*_]/g, " "))?.[1]?.toLowerCase();
  const severity = word ? SEVERITY[word] : "Suggestion";

  const hasHeader = Boolean(word) || /potential issue|refactor suggestion|nitpick/i.test(header);
  const category = hasHeader
    ? header.split(/[|·•]/).map(clean).find((p) => p && !/^(critical|major|minor|trivial|nitpick|quick win)$/i.test(p)) ?? null
    : null;

  const rest = (hasHeader ? lines.slice(1) : lines).map(clean).filter(Boolean);
  const first = rest[0] ?? clean(header);
  const title = cut(first.split(/(?<=[.!?])\s/)[0] || first, 120) || "CodeRabbit comment";
  const all = rest.join(" ");
  const excerpt = cut(all.startsWith(first) ? all.slice(first.length).trim() : all, 220); // do not repeat the title
  return { severity, category, title, excerpt };
}

export function severityCounts(bodies) {
  const counts = { critical: 0, major: 0, other: 0 };
  for (const body of bodies) {
    const s = parseComment(body).severity;
    counts[s === "Critical" ? "critical" : s === "Major" ? "major" : "other"]++;
  }
  return counts;
}
