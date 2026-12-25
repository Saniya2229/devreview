// Prints a random secret for GITHUB_WEBHOOK_SECRET:  node server/make-secret.mjs
import { randomBytes } from "node:crypto";
console.log(randomBytes(32).toString("hex"));
