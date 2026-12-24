import test from "node:test";
import assert from "node:assert/strict";
import worker, { createWorker } from "./worker.js";

const request = (path = "/db-check", options = {}) =>
  new Request(`https://example.workers.dev${path}`, options);
const authorized = { headers: { authorization: "Bearer test-secret" } };
const env = {
  DB_CHECK_TOKEN: "test-secret",
  HYPERDRIVE: { connectionString: "postgres://test.invalid/test" }
};

test("unknown path is rejected", async () => {
  const res = await worker.fetch(request("/"), {});
  assert.equal(res.status, 404);
});

test("non-GET method is rejected", async () => {
  const res = await worker.fetch(request("/db-check", { method: "POST" }), {});
  assert.equal(res.status, 405);
});

test("database check requires bearer token", async () => {
  const res = await worker.fetch(request(), { DB_CHECK_TOKEN: "test-secret" });
  assert.equal(res.status, 401);
});

test("missing Hyperdrive binding is reported", async () => {
  const res = await worker.fetch(request("/db-check", { headers: authorized.headers }), {
    DB_CHECK_TOKEN: "test-secret"
  });
  assert.equal(res.status, 503);
});

test("successful SQL check returns reachable and closes client", async () => {
  let connected = false;
  let ended = false;
  let queried = "";
  class FakeClient {
    constructor(config) {
      assert.equal(config.connectionString, env.HYPERDRIVE.connectionString);
      assert.equal(config.connectionTimeoutMillis, 8000);
    }
    async connect() { connected = true; }
    async query(sql) { queried = sql; return { rows: [{ ok: 1 }] }; }
    async end() { ended = true; }
  }

  const app = createWorker(FakeClient);
  const res = await app.fetch(request("/db-check", { headers: authorized.headers }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, database: "reachable", query: "SELECT 1" });
  assert.equal(connected, true);
  assert.equal(queried, "SELECT 1 AS ok");
  assert.equal(ended, true);
});

test("database connection failure returns 502 and closes client", async () => {
  let ended = false;
  class FailingClient {
    async connect() { throw new Error("private connection details"); }
    async query() { throw new Error("must not be called"); }
    async end() { ended = true; }
  }

  const app = createWorker(FailingClient);
  const res = await app.fetch(request("/db-check", { headers: authorized.headers }), env);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { success: false, error: "database_connection_failed" });
  assert.equal(ended, true);
});
