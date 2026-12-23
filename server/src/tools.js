import { readFileSync } from "node:fs";

// Phase 2 only knows one sample file. Phase 6 will read real pull request files.
const SAMPLES = { "users.js": new URL("./sample/users.js", import.meta.url) };

export function parseFinding(value) {
  const line = Number(value?.line);
  if (!value || !(value.file in SAMPLES) || !Number.isInteger(line) || line < 1) return null;
  return { file: value.file, line, title: String(value.title ?? "").slice(0, 200) };
}

// Tool: readFile. Returns numbered lines around the finding.
export function readFile({ file, line }) {
  const lines = readFileSync(SAMPLES[file], "utf8").trimEnd().split("\n");
  const from = Math.max(1, line - 4);
  const to = Math.min(lines.length, line + 6);
  const text = lines.slice(from - 1, to).map((l, i) => `${from + i}: ${l}`).join("\n");
  return { file, from, to, text };
}
