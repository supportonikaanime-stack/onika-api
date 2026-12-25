const SHIKIMORI_API = "https://shikimori.io/api";
const ANILIBERTY_API = "https://aniliberty.top/api/v1";
const BUILD = "onika-public-api-1";
const TRANSIENT = new Set([408, 425, 429, 500, 502, 503, 504]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, HEAD, OPTIONS",
      "access-control-allow-headers": "Content-Type",
      ...headers
    }
  });
}

function validShikimoriPath(pathname) {
  return pathname === "/api/animes" ||
    /^\/api\/animes\/[1-9]\d{0,14}(?:\/screenshots)?$/.test(pathname);
}

function cacheRequest(incoming) {
  const key = new URL("/__onika_cache" + incoming.pathname + incoming.search, incoming.origin);
  return new Request(key, { method: "GET" });
}

async function cachedJson(request, incoming, target, ctx, ttlSeconds, unavailableCode) {
  let stale = null;
  const key = cacheRequest(incoming);
  try { stale = await caches.default.match(key); } catch { /* Cache API is best-effort. */ }

  try {
    const upstream = await fetch(target, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "OnikaAnime/2.0" },
      redirect: "error",
      signal: AbortSignal.timeout(7000)
    });

    if (upstream.status === 404) {
      await upstream.body?.cancel();
      return json({ error: "not_found" }, 404);
    }

    if (!upstream.ok) {
      await upstream.body?.cancel();
      if (TRANSIENT.has(upstream.status) && stale) {
        const headers = new Headers(stale.headers);
        headers.set("cache-control", "no-store");
        headers.set("x-onika-cache", "STALE");
        return new Response(stale.body, { status: stale.status, headers });
      }
      return json({ error: unavailableCode }, 502);
    }

    const body = await upstream.arrayBuffer();
    const storedHeaders = new Headers(upstream.headers);
    storedHeaders.delete("set-cookie");
    storedHeaders.delete("content-encoding");
    storedHeaders.delete("content-length");
    storedHeaders.set("cache-control", `public, max-age=${Math.max(ttlSeconds, 604800)}`);
    storedHeaders.set("x-content-type-options", "nosniff");
    storedHeaders.set("access-control-allow-origin", "*");
    const stored = new Response(body.slice(0), { status: 200, headers: storedHeaders });
    try { ctx.waitUntil(caches.default.put(key, stored.clone())); } catch { /* Best-effort cache write. */ }
    const clientHeaders = new Headers(storedHeaders);
    clientHeaders.set("cache-control", "no-store");
    clientHeaders.set("x-onika-cache", "MISS");
    return new Response(body, { status: 200, headers: clientHeaders });
  } catch {
    if (stale) {
      const headers = new Headers(stale.headers);
      headers.set("cache-control", "no-store");
      headers.set("x-onika-cache", "STALE");
      return new Response(stale.body, { status: stale.status, headers });
    }
    return json({ error: unavailableCode }, 502);
  }
}

async function handle(request, env, ctx) {
  const incoming = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD, OPTIONS",
        "access-control-allow-headers": "Content-Type",
        "access-control-max-age": "86400",
        "vary": "Origin"
      }
    });
  }
  if (method !== "GET" && method !== "HEAD") {
    return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD, OPTIONS" });
  }

  if (incoming.pathname === "/health") {
    return json({ ok: true, service: "onika-public-api", build: BUILD });
  }

  if (validShikimoriPath(incoming.pathname)) {
    const allowed = new Set(["page", "limit", "order", "search", "kind", "status", "score", "censored"]);
    for (const key of incoming.searchParams.keys()) {
      if (!allowed.has(key)) return json({ error: "unsupported_catalog_filter" }, 400);
    }
    const target = new URL(incoming.pathname + incoming.search, SHIKIMORI_API);
    return cachedJson(request, incoming, target, ctx, 21600, "shikimori_unavailable");
  }

  if (incoming.pathname === "/api/shikimori-metadata") {
    const raw = incoming.searchParams.get("ids");
    if (typeof raw !== "string" || raw.length > 800 ||
        !/^[1-9]\d{0,14}(?:,[1-9]\d{0,14}){0,49}$/.test(raw)) {
      return json({ error: "invalid_ids" }, 400);
    }
    const ids = [...new Set(raw.split(","))];
    const query = "query ($ids: String!, $limit: Int!) { animes(ids: $ids, limit: $limit) { id rating genres { id name russian } poster { mainUrl originalUrl previewUrl } } }";
    const target = new URL("graphql", SHIKIMORI_API + "/");
    try {
      const response = await fetch(target, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { ids: ids.join(","), limit: ids.length } }),
        redirect: "error",
        signal: AbortSignal.timeout(6500)
      });
      if (!response.ok) {
        await response.body?.cancel();
        return json({ error: "shikimori_metadata_unavailable" }, 502);
      }
      const payload = await response.json();
      const rows = payload?.data?.animes;
      if (!Array.isArray(rows)) return json({ error: "shikimori_metadata_unavailable" }, 502);
      const selected = new Set(ids);
      return json({ data: { animes: rows.filter(row => selected.has(String(row?.id))) } }, 200, {
        "cache-control": "public, max-age=300"
      });
    } catch {
      return json({ error: "shikimori_metadata_unavailable" }, 502);
    }
  }

  if (incoming.pathname === "/api/aniliberty/search") {
    const query = incoming.searchParams.get("query");
    if (!query || !query.trim() || query.length > 256) return json({ error: "invalid_query" }, 400);
    const target = new URL("app/search/releases", ANILIBERTY_API + "/");
    target.searchParams.set("query", query.trim());
    return cachedJson(request, incoming, target, ctx, 60, "aniliberty_unavailable");
  }


  const episodePrefix = "/api/aniliberty/episode/";
  if (incoming.pathname.startsWith(episodePrefix)) {
    const episodeId = incoming.pathname.slice(episodePrefix.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(episodeId)) {
      return json({ error: "invalid_episode" }, 400);
    }
    const target = new URL("anime/releases/episodes/" + encodeURIComponent(episodeId), ANILIBERTY_API + "/");
    try {
      const response = await fetch(target, {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(6000)
      });
      if (response.status === 404) return json({ error: "episode_not_found" }, 404);
      if (!response.ok) {
        await response.body?.cancel();
        return json({ error: "aniliberty_unavailable" }, 502);
      }
      return new Response(response.body, {
        status: 200,
        headers: {
          "content-type": response.headers.get("content-type") || "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "access-control-allow-origin": "*"
        }
      });
    } catch {
      return json({ error: "aniliberty_unavailable" }, 502);
    }
  }

  const release = /^\/api\/aniliberty\/release\/([A-Za-z0-9_-]{1,128})$/.exec(incoming.pathname);
  if (release) {
    const target = new URL("anime/releases/" + encodeURIComponent(release[1]), ANILIBERTY_API + "/");
    try {
      const response = await fetch(target, {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(6000)
      });
      if (response.status === 404) return json({ error: "release_not_found" }, 404);
      if (!response.ok) {
        await response.body?.cancel();
        return json({ error: "aniliberty_unavailable" }, 502);
      }
      return new Response(response.body, {
        status: 200,
        headers: {
          "content-type": response.headers.get("content-type") || "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "access-control-allow-origin": "*"
        }
      });
    } catch {
      return json({ error: "aniliberty_unavailable" }, 502);
    }
  }

  return json({ error: "not_found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const response = await handle(request, env, ctx);
      if (request.method === "HEAD") return new Response(null, { status: response.status, headers: response.headers });
      return response;
    } catch {
      return json({ error: "internal_error" }, 500);
    }
  }
};
