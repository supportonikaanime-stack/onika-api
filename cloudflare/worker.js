const SHIKIMORI_API = "https://shikimori.io/api";
const ANILIBERTY_API = "https://aniliberty.top/api/v1";
const VERSION = "native-preview-1";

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

function validIds(raw) {
  return typeof raw === "string" &&
    raw.length <= 800 &&
    /^[1-9]\d{0,14}(?:,[1-9]\d{0,14}){0,49}$/.test(raw);
}

async function upstreamJson(url, init = {}, timeoutMs = 5500) {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { response, data: null };
  }
  return { response, data: await response.json() };
}

async function handle(request) {
  const url = new URL(request.url);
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

  if (url.pathname === "/health") {
    return json({ ok: true, service: "onika-api-native-preview", build: VERSION }, 200, {
      "cache-control": "no-store"
    });
  }

  if (url.pathname === "/api/aniliberty/search") {
    const query = url.searchParams.get("query");
    if (typeof query !== "string" || !query.trim() || query.length > 256) {
      return json({ error: "invalid_query" }, 400);
    }
    try {
      const target = new URL("/app/search/releases", ANILIBERTY_API);
      target.searchParams.set("query", query.trim());
      const { response, data } = await upstreamJson(target, {
        headers: { Accept: "application/json" }
      }, 5000);
      if (response.status === 404) return json({ error: "release_not_found" }, 404);
      if (!response.ok) return json({ error: "aniliberty_unavailable" }, 502);
      return json(data);
    } catch {
      return json({ error: "aniliberty_unavailable" }, 502);
    }
  }

  const releaseMatch = /^\/api\/aniliberty\/release\/([a-zA-Z0-9_-]{1,128})$/.exec(url.pathname);
  if (releaseMatch) {
    try {
      const target = new URL("/anime/releases/" + encodeURIComponent(releaseMatch[1]), ANILIBERTY_API);
      const { response, data } = await upstreamJson(target, {
        headers: { Accept: "application/json" }
      }, 5000);
      if (response.status === 404) return json({ error: "release_not_found" }, 404);
      if (!response.ok) return json({ error: "aniliberty_unavailable" }, 502);
      return json(data, 200, { "cache-control": "no-store" });
    } catch {
      return json({ error: "aniliberty_unavailable" }, 502, { "cache-control": "no-store" });
    }
  }

  if (url.pathname === "/api/shikimori-metadata") {
    const raw = url.searchParams.get("ids");
    if (!validIds(raw)) return json({ error: "invalid_ids" }, 400);
    const ids = [...new Set(raw.split(","))];
    const query = "query ($ids: String!, $limit: Int!) { animes(ids: $ids, limit: $limit) { id rating genres { id name russian } poster { mainUrl originalUrl previewUrl } } }";
    try {
      const { response, data } = await upstreamJson(new URL("/graphql", SHIKIMORI_API), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { ids: ids.join(","), limit: ids.length } })
      }, 5500);
      if (!response.ok) return json({ error: "shikimori_metadata_unavailable" }, 502);
      const rows = data?.data?.animes;
      if (!Array.isArray(rows)) return json({ error: "shikimori_metadata_unavailable" }, 502);
      const selected = new Set(ids);
      return json({ data: { animes: rows.filter(row => selected.has(String(row?.id))) } }, 200, {
        "cache-control": "public, max-age=300"
      });
    } catch {
      return json({ error: "shikimori_metadata_unavailable" }, 502);
    }
  }

  return json({ error: "not_found" }, 404);
}

export default {
  async fetch(request) {
    try {
      const response = await handle(request);
      if (request.method === "HEAD") {
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return response;
    } catch {
      return json({ error: "internal_error" }, 500);
    }
  }
};
