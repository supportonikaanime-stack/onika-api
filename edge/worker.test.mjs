import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

const env = { API_ORIGIN: "https://onika-api.relaxdev.ru" };

test("rejects paths outside the API surface", async () => {
  const request = new Request("https://onika-api-edge.example.workers.dev/private");
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});

test("rejects unsupported HTTP methods", async () => {
  const request = new Request("https://onika-api-edge.example.workers.dev/health", { method: "DELETE" });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 405);
});

test("forwards the fixed API path, authorization and browser origin", async (t) => {
  const originalFetch = globalThis.fetch;
  let received;
  globalThis.fetch = async (request) => {
    received = {
      url: request.url,
      authorization: request.headers.get("authorization"),
      origin: request.headers.get("origin"),
      body: await request.text()
    };
    return Response.json({ ok: true }, { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const request = new Request("https://onika-api-edge.example.workers.dev/api/personal/player-progress?limit=20", {
    method: "POST",
    headers: {
      "Authorization": "Bearer test-access-token",
      "Content-Type": "application/json",
      "Origin": "https://supportonikaanime-stack.github.io"
    },
    body: JSON.stringify({ items: [] })
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.status, 200);
  assert.equal(received.url, "https://onika-api.relaxdev.ru/api/personal/player-progress?limit=20");
  assert.equal(received.authorization, "Bearer test-access-token");
  assert.equal(received.origin, "https://supportonikaanime-stack.github.io");
  assert.deepEqual(JSON.parse(received.body), { items: [] });
  assert.deepEqual(await response.json(), { ok: true });
});

test("does not follow redirects to a second upstream host", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, {
    status: 302,
    headers: { Location: "https://example.net/redirect" }
  });
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(
    new Request("https://onika-api-edge.example.workers.dev/health"),
    env
  );
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "upstream_redirect_disallowed" });
});

test("rejects an invalid upstream configuration", async () => {
  const response = await worker.fetch(
    new Request("https://onika-api-edge.example.workers.dev/health"),
    { API_ORIGIN: "http://127.0.0.1:8080" }
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "edge_origin_not_configured" });
});
