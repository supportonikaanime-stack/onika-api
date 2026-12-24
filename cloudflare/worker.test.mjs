import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const originalFetch = globalThis.fetch;

test("health endpoint identifies the preview worker", async () => {
  const response = await worker.fetch(new Request("https://preview.test/health"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: "onika-api-native-preview",
    build: "native-preview-1"
  });
});

test("unknown routes return JSON 404", async () => {
  const response = await worker.fetch(new Request("https://preview.test/not-a-route"));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});

test("unsupported methods return 405", async () => {
  const response = await worker.fetch(new Request("https://preview.test/health", { method: "DELETE" }));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD, OPTIONS");
});

test("Shikimori metadata validates IDs before making a request", async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("should not fetch"); };
  try {
    const response = await worker.fetch(new Request("https://preview.test/api/shikimori-metadata?ids=0"));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_ids" });
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Shikimori metadata uses the fixed upstream and filters unexpected IDs", async () => {
  let target;
  let body;
  globalThis.fetch = async (input, init) => {
    target = String(input);
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({
      data: { animes: [{ id: "12", rating: 8 }, { id: "999", rating: 1 }] }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const response = await worker.fetch(new Request("https://preview.test/api/shikimori-metadata?ids=12,12"));
    assert.equal(response.status, 200);
    assert.equal(target, "https://shikimori.io/api/graphql");
    assert.deepEqual(body.variables, { ids: "12", limit: 1 });
    assert.deepEqual(await response.json(), { data: { animes: [{ id: "12", rating: 8 }] } });
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AniLiberty search validates query", async () => {
  const response = await worker.fetch(new Request("https://preview.test/api/aniliberty/search?query=%20"));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_query" });
});
