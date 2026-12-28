import { fileURLToPath } from "node:url";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch {
  console.warn("No .env file found in the devreview folder.");
}

const { createApp } = await import("./app.js");
const { createDb, explainDbError, migrate } = await import("./db.js");
const { createDbPrefs, createMemoryPrefs } = await import("./prefs.js");
const { createDbChats, createMemoryChats } = await import("./chats.js");
const { createDbReplies, createMemoryReplies } = await import("./replies.js");
const { createDbStore } = await import("./dbStore.js");
const { createSessions } = await import("./sessions.js");
const { createStore } = await import("./store.js");

const port = Number(process.env.PORT) || 4000;
let db = null;

if (process.env.DATABASE_URL) {
  if (!process.env.SESSION_SECRET) {
    console.error("PROBLEM: SESSION_SECRET is missing in .env. Run: node server/make-secret.mjs  and add the result as SESSION_SECRET=...");
    process.exit(1);
  }
  try {
    db = createDb(process.env.DATABASE_URL);
    const applied = await migrate(db);
    if (applied.length) console.log(`Database ready. Created tables: ${applied.join(", ")}`);
  } catch (error) {
    console.error("PROBLEM: could not use the database.", explainDbError(error));
    process.exit(1);
  }
} else {
  console.warn("WARNING: DATABASE_URL is not set, so reviews and logins are lost when the server restarts.");
}

const sessions = createSessions(undefined, { db });
const restored = await sessions.load();
const server = createApp({
  sessions,
  store: db ? createDbStore(db) : createStore(),
  prefs: db ? createDbPrefs(db) : createMemoryPrefs(),
  chats: db ? createDbChats(db) : createMemoryChats(),
  replies: db ? createDbReplies(db) : createMemoryReplies(),
  storage: db ? "database" : "memory",
}).listen(port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`Server running on http://localhost:${port}`);
  console.log(`Storage: ${db ? `PostgreSQL database (${restored} saved login${restored === 1 ? "" : "s"} restored)` : "memory only"}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close();
    (db ? db.close() : Promise.resolve()).finally(() => process.exit(0));
  });
}
