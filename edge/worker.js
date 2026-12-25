const ALLOWED_METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST"]);
const HOP_BY_HOP_HEADERS = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
];

function jsonError(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

function configuredOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password ||
        url.port || url.pathname !== "/" || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function isApiPath(pathname) {
  return pathname === "/health" ||
    pathname.startsWith("/health/") ||
    pathname.startsWith("/api/");
}

export default {
  async fetch(request, env) {
    const origin = configuredOrigin(env.API_ORIGIN);
    if (!origin) return jsonError(503, "edge_origin_not_configured");

    const incoming = new URL(request.url);
    if (!isApiPath(incoming.pathname)) return jsonError(404, "not_found");

    const method = request.method.toUpperCase();
    if (!ALLOWED_METHODS.has(method)) return jsonError(405, "method_not_allowed");

    const upstreamUrl = new URL(incoming.pathname + incoming.search, origin);
    if (upstreamUrl.origin !== origin.origin) return jsonError(400, "invalid_upstream");

    try {
      const upstreamRequest = new Request(upstreamUrl, request);
      for (const name of HOP_BY_HOP_HEADERS) upstreamRequest.headers.delete(name);
      upstreamRequest.headers.delete("host");
      upstreamRequest.headers.delete("x-forwarded-for");
      upstreamRequest.headers.delete("x-forwarded-host");
      upstreamRequest.headers.delete("x-real-ip");
      upstreamRequest.headers.delete("forwarded");
      const safeRequest = new Request(upstreamRequest, { redirect: "manual" });
      const upstream = await fetch(safeRequest);

      // Do not follow redirects to arbitrary hosts. All API endpoints are expected
      // to answer directly; a redirect would make the browser bypass this relay.
      // 304 is cache revalidation, not a redirect, and must pass through.
      if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
        const location = upstream.headers.get("location");
        let redirectTarget = null;
        try {
          const parsed = location ? new URL(location, upstreamUrl) : null;
          if (parsed) redirectTarget = { origin: parsed.origin, pathname: parsed.pathname };
        } catch {
          redirectTarget = { invalid: true };
        }
        console.warn("Onika API upstream redirect blocked", {
          status: upstream.status,
          target: redirectTarget
        });
        await upstream.body?.cancel();
        return jsonError(502, "upstream_redirect_disallowed");
      }

      const responseHeaders = new Headers(upstream.headers);
      for (const name of HOP_BY_HOP_HEADERS) responseHeaders.delete(name);
      responseHeaders.set("x-onika-api-relay", "edge");
      responseHeaders.set("x-content-type-options", "nosniff");

      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders
      });
    } catch {
      return jsonError(502, "upstream_unavailable");
    }
  }
};
