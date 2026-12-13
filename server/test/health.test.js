import { test } from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/app.js";

test("health route answers ok", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const res = await fetch(`http://localhost:${server.address().port}/api/health`);
  assert.equal((await res.json()).status, "ok");
  server.close();
});
