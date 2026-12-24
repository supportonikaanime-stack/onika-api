import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

test("unknown path is rejected", async () => {
  const res = await worker.fetch(new Request("https://example.workers.dev/"), {});
  assert.equal(res.status, 404);
});

test("database check requires bearer token", async () => {
  const res = await worker.fetch(new Request("https://example.workers.dev/db-check"), {
    DB_CHECK_TOKEN: "test-secret"
  });
  assert.equal(res.status, 401);
});
