import { fileURLToPath } from "node:url";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch {
  console.warn("No .env file found in the devreview folder.");
}
process.env.COPILOTKIT_TELEMETRY_DISABLED ??= "true";

const { createApp } = await import("./app.js");
const port = Number(process.env.PORT) || 4000;

// Local only: this route has no login yet, and it uses your API key.
createApp({ port }).listen(port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`Server running on http://localhost:${port}`);
});
