import { test } from "node:test";
import assert from "node:assert/strict";
import { parseComment, severityCounts } from "../src/findings.js";

test("reads the severity, category and title of a CodeRabbit comment", () => {
  const newer = "⚠️ **Major** · Functional Correctness · Quick win\n\n**Stop before `scores.length`.**\n\nFor `[10, 20]` the loop also reads `scores[2]`.\n\n<details><summary>Prompt for AI agents</summary>do not show this</details>";
  const a = parseComment(newer);
  assert.deepEqual([a.severity, a.category, a.title], ["Major", "Functional Correctness", "Stop before scores.length."]);
  assert.ok(a.excerpt.startsWith("For [10, 20] the loop also reads") && !a.excerpt.includes("do not show") && !a.excerpt.includes("Stop before"));

  const older = "_⚠️ Potential issue_ | _🔴 Critical_\n\n**SQL is built from user input.** Use a parameter.";
  const b = parseComment(older);
  assert.deepEqual([b.severity, b.category, b.title], ["Critical", "Potential issue", "SQL is built from user input."]);

  const c = parseComment("_🛠️ Refactor suggestion_ | _🟡 Minor_\n\nRename this variable.");
  assert.deepEqual([c.severity, c.category, c.title], ["Minor", "Refactor suggestion", "Rename this variable."]);
});

test("copes with plain, empty and odd comments", () => {
  assert.deepEqual(parseComment("Looks good to me."), { severity: "Suggestion", category: null, title: "Looks good to me.", excerpt: "" });
  assert.equal(parseComment("").title, "CodeRabbit comment");
  assert.equal(parseComment(null).severity, "Suggestion");
  assert.equal(parseComment("x".repeat(500)).title.length <= 120, true);
  assert.equal(parseComment("🧹 Nitpick · Style\n\nUse const.").severity, "Nitpick");
  assert.deepEqual(severityCounts(["Major issue", "_x_ | _Critical_", "plain", "minor thing"]), { critical: 1, major: 1, other: 2 });
});
