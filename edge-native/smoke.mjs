import assert from "node:assert/strict";

const base = "https://onika-public-api.support-onikaanime.workers.dev";
const health = await fetch(base + "/health", { signal: AbortSignal.timeout(10000) });
assert.equal(health.status, 200, "public Worker health must be reachable");
const healthData = await health.json();
assert.equal(healthData.service, "onika-public-api");

const catalog = await fetch(base + "/api/animes?page=1&limit=1&order=popularity&censored=true", {
  headers: { Accept: "application/json" },
  signal: AbortSignal.timeout(15000)
});
assert.equal(catalog.status, 200, "Shikimori catalog proxy must return HTTP 200");
const items = await catalog.json();
assert.ok(Array.isArray(items), "catalog response must be an array");
const releases = await fetch(base + "/api/aniliberty/search?query=naruto", {
  headers: { Accept: "application/json" },
  signal: AbortSignal.timeout(15000)
});
assert.equal(releases.status, 200, "AniLiberty search proxy must return HTTP 200");
const releaseItems = await releases.json();
assert.ok(Array.isArray(releaseItems), "AniLiberty search response must be an array");
const progressGate = await fetch("https://wsaykqhojwfhpqzxptke.supabase.co/functions/v1/onika-player-progress", {
  method: "POST",
  headers: {
    apikey: "sb_publishable_POCZfCJH8M-9Oj3qVKV6pw_GrzJBppw",
    "content-type": "application/json"
  },
  body: JSON.stringify({ action: "pull" }),
  signal: AbortSignal.timeout(10000)
});
assert.equal(progressGate.status, 401, "player progress endpoint must reject requests without a JWT");
console.log("Public API smoke test passed:", { build: healthData.build, catalogItems: items.length, releaseItems: releaseItems.length, progressAuthGate: progressGate.status });
