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
const releaseKey = releaseItems[0]?.alias || releaseItems[0]?.id;
assert.ok(releaseKey, "AniLiberty search results must include a release identifier");
const releaseResponse = await fetch(base + "/api/aniliberty/release/" + encodeURIComponent(String(releaseKey)), {
  headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000)
});
assert.equal(releaseResponse.status, 200, "AniLiberty release detail proxy must return HTTP 200");
const releaseDetail = await releaseResponse.json();
assert.ok(Array.isArray(releaseDetail.episodes), "release detail must include an episode list");
const firstEpisodeId = releaseDetail.episodes[0]?.id;
assert.ok(typeof firstEpisodeId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(firstEpisodeId),
  "AniLiberty release must include a UUID episode id");
const episodeResponse = await fetch(base + "/api/aniliberty/episode/" + encodeURIComponent(firstEpisodeId), {
  headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000)
});
assert.equal(episodeResponse.status, 200, "AniLiberty episode metadata proxy must return HTTP 200");
const episodeMetadata = await episodeResponse.json();
function hasHlsSource(value, path = "", depth = 0, seen = new Set()) {
  if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return false;
  seen.add(value);
  return Object.entries(value).some(([key, child]) => {
    const label = path ? path + "_" + key : key;
    if (typeof child === "string") {
      return (child.startsWith("https://") && (/\\.m3u8(?:[?#]|$)/i.test(child) || /hls|m3u8/i.test(label)));
    }
    return hasHlsSource(child, label, depth + 1, seen);
  });
}
assert.ok(hasHlsSource(episodeMetadata), "episode metadata must include an HTTPS HLS source");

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
console.log("Public API smoke test passed:", { build: healthData.build, catalogItems: items.length, releaseItems: releaseItems.length, episodes: releaseDetail.episodes.length, episodeMetadata: episodeResponse.status, progressAuthGate: progressGate.status });
