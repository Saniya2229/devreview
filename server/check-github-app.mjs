// Run from the devreview folder:  node server/check-github-app.mjs
import { fileURLToPath } from "node:url";

try { process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); }
catch { console.log("PROBLEM: no .env file in the devreview folder."); process.exit(1); }

const { runChecks } = await import("./src/checks.js");
const results = await runChecks();
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.ok || !r.hint ? "" : "\n      -> " + r.hint}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed. Fix the first FAIL, then run this again.` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
