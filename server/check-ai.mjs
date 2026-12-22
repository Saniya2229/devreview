// Run from the devreview folder:  node server/check-ai.mjs
import { fileURLToPath } from "node:url";

try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  console.log("PROBLEM: no .env file in the devreview folder (it must be named exactly .env).");
  process.exit(1);
}
console.log("Key found:", Boolean(process.env.GEMINI_API_KEY));
console.log("Model    :", process.env.GEMINI_MODEL || "gemini-3.8-flash");

const { geminiStream } = await import("./src/gemini.js");
try {
  let text = "";
  for await (const part of geminiStream({
    contents: [{ role: "user", parts: [{ text: "Say hello in five words." }] }],
    systemInstruction: "Be brief.",
  })) text += part;
  console.log("WORKS. Gemini said:", text.trim());
} catch (error) {
  console.log("PROBLEM:", error.message);
  process.exit(1);
}
