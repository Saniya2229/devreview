// Forwards GitHub webhooks from your smee.io link to this computer:  npm run webhooks
import { fileURLToPath } from "node:url";
import SmeeClient from "smee-client";

try { process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); }
catch { console.error("PROBLEM: no .env file in the devreview folder."); process.exit(1); }

const source = process.env.SMEE_URL;
if (!source) { console.error("PROBLEM: SMEE_URL is missing in .env (get a link at https://smee.io)"); process.exit(1); }
const target = `http://127.0.0.1:${Number(process.env.PORT) || 4000}/webhooks/github`;

try {
  await new SmeeClient({ source, target, logger: console }).start();
  console.log("Leave this window open. GitHub events now reach your server.");
} catch (error) {
  console.error("PROBLEM: could not connect to smee.io. Check SMEE_URL and your internet.", error?.message ?? "");
  process.exit(1);
}
