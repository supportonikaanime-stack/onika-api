import { createClient } from "npm:@supabase/supabase-js@2";

const corsOrigins = new Set([
  "https://supportonikaanime-stack.github.io",
  "http://localhost:4173",
  "http://127.0.0.1:4173"
]);
const json = (body: unknown, status = 200, origin = "") => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...(origin ? {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-max-age": "86400",
      "vary": "Origin"
    } : {})
  }
});

function cleanRow(row: any) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const validId = (value: unknown, pattern: RegExp) => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const text = String(value);
    return pattern.test(text) ? text : "";
  };
  const animeId = validId(row.animeId, /^(?:shikimori_)?[1-9]\d{0,14}$/);
  const releaseKey = validId(row.releaseKey, /^[a-zA-Z0-9_.-]{1,180}$/);
  const ordinal = validId(row.ordinal, /^\d{1,6}(?:\.\d{1,6})?$/);
  const updated = row.updated;
  const position = row.position;
  const duration = row.duration;
  if (!animeId || !releaseKey || !ordinal || !Number.isSafeInteger(updated) || updated <= 0 ||
      !Number.isFinite(position) || position < 0 || position > 86400 ||
      !Number.isFinite(duration) || duration < 0 || duration > 86400 || typeof row.done !== "boolean") return null;
  const safeUrl = (value: unknown) => {
    if (typeof value !== "string" || value.length > 600) return "";
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 600 ? url.href : "";
    } catch { return ""; }
  };
  const title = typeof row.title === "string"
    ? Array.from(row.title.replace(/[\u0000-\u001f\u007f\ud800-\udfff]/gu, "")).slice(0, 240).join("").trim()
    : "";
  const payload = {
    position, duration, title: title || "Аниме",
    releaseId: validId(row.releaseId, /^[1-9]\d{0,14}$/),
    shikimoriId: validId(row.shikimoriId, /^[1-9]\d{0,14}$/),
    poster: safeUrl(row.poster),
    episodeImage: safeUrl(row.episodeImage),
    kind: validId(row.kind, /^[a-z_]{1,32}$/),
    status: validId(row.status, /^[a-z_]{1,32}$/),
    total: Number.isInteger(row.total) && row.total > 0 && row.total <= 100000 ? row.total : null
  };
  return { anime_id: animeId, release_key: releaseKey, ordinal, played_ms: updated, done: row.done, payload };
}

function toClient(row: any) {
  if (!row || typeof row !== "object") return null;
  const clean = cleanRow({
    ...row.payload,
    animeId: row.anime_id,
    releaseKey: row.release_key,
    ordinal: row.ordinal,
    updated: Number(row.played_ms),
    done: row.done
  });
  if (!clean) return null;
  const position = Number(clean.payload.position);
  const duration = Number(clean.payload.duration);
  const done = Boolean(clean.done && duration > 0 &&
    position >= duration - Math.max(1, duration * 0.001));
  return {
    ...clean.payload,
    animeId: clean.anime_id,
    releaseKey: clean.release_key,
    ordinal: clean.ordinal,
    updated: clean.played_ms,
    done
  };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (origin && !corsOrigins.has(origin)) return json({ error: "origin_not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-max-age": "86400",
      "vary": "Origin"
    }
  });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);

  const authHeader = req.headers.get("authorization") || "";
  const match = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authHeader);
  if (!match) return json({ error: "session_required" }, 401, origin);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !anonKey || !serviceKey) return json({ error: "progress_service_not_configured" }, 503, origin);

  const userClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await userClient.auth.getUser(match[1]);
  if (userError || !userData.user) return json({ error: "session_required" }, 401, origin);
  const userId = userData.user.id;

  let body: any;
  try {
    const raw = await req.text();
    if (raw.length > 50000) return json({ error: "invalid_input" }, 413, origin);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_input" }, 400, origin);
  }
  const action = body?.action;
  if (action !== "pull" && action !== "save") return json({ error: "invalid_input" }, 400, origin);

  const rule = action === "pull"
    ? { route: "/player-progress", limit: 60 }
    : { route: "/player-progress-save", limit: 120 };
  const { data: rate, error: rateError } = await admin.rpc("oa_api_rate_limit_consume_server", {
    p_key: userId + ":" + rule.route,
    p_limit: rule.limit,
    p_window_ms: 60000
  });
  if (rateError || !rate || typeof rate.allowed !== "boolean") {
    return json({ error: "progress_service_unavailable" }, 503, origin);
  }
  if (!rate.allowed) return json({
    error: "rate_limited",
    retry_after_ms: Number.isSafeInteger(rate.retry_after_ms) ? Math.max(1000, rate.retry_after_ms) : 60000
  }, 429, origin);

  if (action === "pull") {
    const { data, error } = await admin.from("onika_player_progress")
      .select("anime_id,release_key,ordinal,played_ms,done,payload")
      .eq("user_id", userId)
      .order("played_ms", { ascending: false })
      .order("anime_id", { ascending: true })
      .order("release_key", { ascending: true })
      .order("ordinal", { ascending: true })
      .limit(600);
    if (error || !Array.isArray(data)) return json({ error: "player_progress_unavailable" }, 502, origin);
    return json({ items: data.map(toClient).filter(Boolean), serverTime: Date.now() }, 200, origin);
  }

  const batch = body?.items;
  if (!Array.isArray(batch) || !batch.length || batch.length > 12) return json({ error: "invalid_input" }, 400, origin);
  const seen = new Set<string>();
  const items = [];
  const latestAcceptedTimestamp = Date.now() + 120000;
  for (const item of batch) {
    const row = cleanRow(item);
    if (!row || row.played_ms > latestAcceptedTimestamp) return json({ error: "invalid_input" }, 400, origin);
    const key = JSON.stringify([row.anime_id, row.release_key, row.ordinal]);
    if (seen.has(key)) return json({ error: "invalid_input" }, 400, origin);
    seen.add(key);
    items.push(row);
  }

  const { data, error } = await admin.rpc("oa_player_progress_save_server", {
    p_uid: userId,
    p_items: items
  });
  if (error || !Array.isArray(data) || data.length !== items.length) {
    return json({ error: "player_progress_unavailable" }, 502, origin);
  }
  const saved = data.map(toClient);
  if (saved.some((row: any) => !row)) return json({ error: "player_progress_unavailable" }, 502, origin);
  return json({ items: saved, serverTime: Date.now() }, 200, origin);
});
