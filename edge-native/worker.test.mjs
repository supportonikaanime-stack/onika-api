import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

function fakeCache() {
  const values = new Map();
  return {
    values,
    async match(request) { return values.get(request.url)?.clone() || undefined; },
    async put(request, response) { values.set(request.url, response.clone()); }
  };
}

function context() { return { waitUntil(promise) { promise.catch(() => {}); } }; }
function cacheControlFromStored(cache) { return [...cache.values.values()][0]?.headers.get("cache-control") || ""; }

test("health and unsupported paths are explicit", async () => {
  const health = await worker.fetch(new Request("https://api.example/health"), {}, context());
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, "onika-public-api");
  const missing = await worker.fetch(new Request("https://api.example/private"), {}, context());
  assert.equal(missing.status, 404);
});

test("catalog requests use the fixed Shikimori origin and preserve filters", async (t) => {
  const originalFetch = globalThis.fetch;
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  let target;
  globalThis.fetch = async (url) => {
    target = String(url);
    return Response.json([{ id: 1, name: "Cowboy Bebop" }]);
  };
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request("https://api.example/api/animes?page=2&limit=12&order=ranked"), {}, context());
  assert.equal(response.status, 200);
  assert.equal(new URL(target).origin, "https://shikimori.io");
  assert.equal(new URL(target).pathname, "/api/animes");
  assert.equal(new URL(target).searchParams.get("page"), "2");
  assert.equal(response.headers.get("x-onika-cache"), "MISS");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(cacheControlFromStored(cache), "public, max-age=604800");
});

test("a valid empty result is returned and cached, not replaced by stale data", async (t) => {
  const originalFetch = globalThis.fetch;
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  const url = "https://api.example/api/animes?page=1&limit=12&order=popularity";
  const key = new Request("https://api.example/__onika_cache/api/animes?page=1&limit=12&order=popularity");
  await cache.put(key, Response.json([{ id: 99 }]));
  globalThis.fetch = async () => Response.json([]);
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request(url), {}, context());
  assert.deepEqual(await response.json(), []);
  assert.equal(response.headers.get("x-onika-cache"), "MISS");
});

test("temporary upstream failure falls back to the exact cached query", async (t) => {
  const originalFetch = globalThis.fetch;
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  const url = "https://api.example/api/animes?page=3&limit=12&order=ranked";
  const key = new Request("https://api.example/__onika_cache/api/animes?page=3&limit=12&order=ranked");
  await cache.put(key, Response.json([{ id: 3 }]));
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request(url), {}, context());
  assert.deepEqual(await response.json(), [{ id: 3 }]);
  assert.equal(response.headers.get("x-onika-cache"), "STALE");
});

test("empty or invalid ids are rejected and 404 is not stale-fallback", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.caches = { default: fakeCache() };
  globalThis.fetch = async () => new Response("not found", { status: 404 });
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const invalid = await worker.fetch(new Request("https://api.example/api/shikimori-metadata?ids=1,evil"), {}, context());
  assert.equal(invalid.status, 400);
  const missing = await worker.fetch(new Request("https://api.example/api/animes/123"), {}, context());
  assert.equal(missing.status, 404);
});

test("AniLiberty search is proxied to a fixed API host", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.caches = { default: fakeCache() };
  let target;
  globalThis.fetch = async (url) => { target = String(url); return Response.json({ data: [] }); };
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request("https://api.example/api/aniliberty/search?query=naruto"), {}, context());
  assert.equal(response.status, 200);
  assert.equal(new URL(target).origin, "https://aniliberty.top");
  assert.equal(new URL(target).pathname, "/api/v1/app/search/releases");
});

test("episode metadata uses the fixed AniLiberty episode endpoint and is not cached", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.caches = { default: fakeCache() };
  let target;
  globalThis.fetch = async (url) => {
    target = String(url);
    return Response.json({ id: "a159552a-9fa7-4737-867b-d22cf7115602", hls_720: "https://cdn.example/video.m3u8" });
  };
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request("https://api.example/api/aniliberty/episode/a159552a-9fa7-4737-867b-d22cf7115602"), {}, context());
  assert.equal(response.status, 200);
  assert.equal(new URL(target).origin, "https://aniliberty.top");
  assert.equal(new URL(target).pathname, "/api/v1/anime/releases/episodes/a159552a-9fa7-4737-867b-d22cf7115602");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("AniLiberty release detail uses the versioned API path", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.caches = { default: fakeCache() };
  let target;
  globalThis.fetch = async (url) => {
    target = String(url);
    return Response.json({ id: 7, alias: "frieren", episodes: [] });
  };
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.caches; });
  const response = await worker.fetch(new Request("https://api.example/api/aniliberty/release/frieren"), {}, context());
  assert.equal(response.status, 200);
  assert.equal(new URL(target).origin, "https://aniliberty.top");
  assert.equal(new URL(target).pathname, "/api/v1/anime/releases/frieren");
  assert.equal(response.headers.get("cache-control"), "no-store");
});
