import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import pg from 'pg';

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  });
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
const PORT = Number(process.env.PORT || 10000);
const DATABASE_URL = process.env.DATABASE_URL;
const pool = DATABASE_URL ? new pg.Pool({
  connectionString: DATABASE_URL,
  connectionTimeoutMillis: 5000,
  query_timeout: 5000,
  max: 5
}) : null;
if (pool) pool.on('error', error => console.error('PostgreSQL pool error:', error.code || 'unknown'));
const SHIKIMORI_API = 'https://shikimori.io/api';
const CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const CATALOG_TTL_MS = CACHE_TTL_MS;

const XP_ANIME_METADATA_TTL_MS = 1000 * 60 * 60 * 6;
const xpAnimeMetadataCache = new Map();

async function getXPAnimeMetadata(animeId) {
  const cached = xpAnimeMetadataCache.get(animeId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const response = await fetch(`${SHIKIMORI_API}/animes/${animeId}`, {
    headers: {Accept: 'application/json', 'User-Agent': 'OnikaAnime/1.0'},
    redirect: 'error',
    signal: AbortSignal.timeout(6000)
  });
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Shikimori XP metadata unavailable');
  }

  const payload = await response.json();
  if (Number(payload?.id) !== animeId) return null;

  const kind = typeof payload.kind === 'string' ? payload.kind.trim().toLowerCase() : '';
  const status = typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : '';
  const episodes = Number(payload.episodes);
  const durationMinutes = Number(payload.duration);
  const metadata = {
    id: animeId,
    kind,
    status,
    episodes: Number.isInteger(episodes) && episodes >= 1 && episodes <= 10000 ? episodes : null,
    durationMinutes: Number.isFinite(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 720
      ? durationMinutes : null
  };

  if (xpAnimeMetadataCache.size >= 1000) {
    const oldest = xpAnimeMetadataCache.keys().next().value;
    if (oldest !== undefined) xpAnimeMetadataCache.delete(oldest);
  }
  xpAnimeMetadataCache.set(animeId, {value: metadata, expiresAt: Date.now() + XP_ANIME_METADATA_TTL_MS});
  return metadata;
}

// Keep credentialed operations separate from the public catalog CORS policy.
const loginPath = '/api/auth/login';
app.use(loginPath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.vary('Origin');
  const origin = req.get('Origin');
  const configured = (process.env.ONIKA_WEB_ORIGIN || '').trim();
  if (!configured || !origin || origin !== configured) {
    return res.status(403).json({ error: 'origin_not_allowed' });
  }
  res.set('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    return res.sendStatus(204);
  }
  if (req.method !== 'POST') return res.sendStatus(405);
  if (!req.is('application/json')) return res.sendStatus(415);
  next();
});
app.post(loginPath, express.json({ limit: '8kb' }), async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = req.body?.password;
  if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024) {
    return res.status(400).json({ error: 'invalid_input' });
  }
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  let project;
  try {
    project = new URL(process.env.SUPABASE_URL?.trim());
    if (project.protocol !== 'https:' || project.username || project.password || project.port ||
        project.pathname !== '/' || project.search || project.hash || !key) throw new Error();
    if (!key.startsWith('sb_publishable_')) {
      const parts = key.split('.');
      if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part)) ||
          JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))?.role !== 'anon') throw new Error();
    }
  } catch {
    return res.status(503).json({ error: 'auth_unavailable' });
  }
  try {
    const upstream = await fetch(new URL('/auth/v1/token?grant_type=password', project), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    if (upstream.status === 429) return res.status(429).json({ error: 'too_many_attempts' });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      if (body?.error_code === 'email_not_confirmed') return res.status(400).json({ error: 'email_not_confirmed' });
      if (body?.error_code === 'invalid_credentials' || body?.error === 'invalid_grant') {
        return res.status(400).json({ error: 'invalid_credentials' });
      }
      return res.status(502).json({ error: 'auth_unavailable' });
    }
    if (typeof body?.access_token !== 'string' || !body.access_token ||
        typeof body?.refresh_token !== 'string' || !body.refresh_token) {
      return res.status(502).json({ error: 'auth_unavailable' });
    }
    return res.json({ access_token: body.access_token, refresh_token: body.refresh_token });
  } catch {
    return res.status(502).json({ error: 'auth_unavailable' });
  }
});
app.use(loginPath, (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'invalid_input' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_input' });
  return res.status(500).json({ error: 'auth_unavailable' });
});

// Separate endpoints: the deployed frontend can keep using /api/auth/login.
const sessionPath = '/api/auth/session';
const sessionCookie = '__Host-onika-session';
const sessionOptions = 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned';
function sessionKey() {
  const raw = process.env.ONIKA_SESSION_KEY?.trim();
  return /^[a-fA-F0-9]{64}$/.test(raw || '') ? Buffer.from(raw, 'hex') : null;
}
function sealSession(key, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}
function readSession(req, key) {
  const matches = (req.get('Cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(sessionCookie + '='));
  if (matches.length !== 1) return null;
  const raw = matches[0].slice(sessionCookie.length + 1);
  if (raw.length > 3700 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const bytes = Buffer.from(raw, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
    return data.until > Date.now() && typeof data.access === 'string' && typeof data.refresh === 'string' ? data : null;
  } catch { return null; }
}
function writeSession(res, key, data) {
  const value = sealSession(key, data);
  if (value.length > 3700) return false;
  res.append('Set-Cookie', `${sessionCookie}=${value}; ${sessionOptions}; Max-Age=${Math.max(0, Math.ceil((data.until - Date.now()) / 1000))}`);
  return true;
}
function clearSession(res) {
  res.append('Set-Cookie', `${sessionCookie}=; ${sessionOptions}; Max-Age=0`);
}
function getSupabasePublicApiKey() {
  const candidates = [
    {value: process.env['SUPABASE_PUBLISHABLE_KEY'], type: 'publishable'},
    {value: process.env['SUPABASE_ANON_KEY'], type: 'anon'},
    {value: process.env['SUPABASE_KEY'], type: 'legacy'}
  ];

  for (const candidate of candidates) {
    const key = typeof candidate.value === 'string' ? candidate.value.trim() : '';
    if (!key || key.length > 8192) continue;
    if (candidate.type === 'publishable' && /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key)) {
      return {key, type: candidate.type};
    }
    try {
      const parts = key.split('.');
      if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) continue;
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (claims?.role === 'anon') return {key, type: 'anon'};
    } catch {
      // Ignore malformed environment values and try the next public key.
    }
  }
  return null;
}
function getSupabaseProjectUrl() {
  const raw = typeof process.env.SUPABASE_URL === 'string' ? process.env.SUPABASE_URL.trim() : '';
  const project = new URL(raw);
  if (project.protocol !== 'https:' || project.username || project.password || project.port ||
      project.pathname !== '/' || project.search || project.hash) throw new Error('Invalid Supabase URL');
  return project;
}

async function sessionUpstream(path, {token, body, method = 'POST', prefer} = {}) {
  const project = getSupabaseProjectUrl();
  const apiKey = getSupabasePublicApiKey();
  if (!apiKey) throw new Error('Supabase gateway API key is not configured');

  return fetch(new URL(path, project), {
    method, redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { apikey: apiKey.key, Accept: 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {}),
      ...(body ? {'Content-Type': 'application/json'} : {}),
      ...(prefer ? {Prefer: prefer} : {}) },
    ...(body ? {body: JSON.stringify(body)} : {})
  });
}
function getSupabaseServiceCredentials() {
  // Supabase now supports both opaque sb_secret_* keys and legacy service_role JWTs.
  // Prefer the modern server-only secret key, but keep the legacy name for existing hosts.
  const candidates = [
    process.env['SUPABASE_SECRET_KEY'],
    process.env['SUPABASE_SERVICE_ROLE_KEY']
  ];

  for (const raw of candidates) {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!key || key.length > 8192) continue;

    if (/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(key)) {
      return {key, authorization: null, type: 'secret'};
    }

    try {
      const parts = key.split('.');
      if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) continue;
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (claims?.role === 'service_role') {
        return {key, authorization: `Bearer ${key}`, type: 'legacy'};
      }
    } catch {
      // Ignore an invalid candidate and check the other supported variable.
    }
  }

  return null;
}
async function supabaseAuthUpstream(accessToken) {
  const credentials = getSupabaseServiceCredentials();
  const project = getSupabaseProjectUrl();
  if (!credentials) throw new Error('Supabase service credentials are not configured');
  if (typeof accessToken !== 'string' || accessToken.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken)) {
    throw new Error('Invalid Supabase user access token');
  }
  return fetch(new URL('/auth/v1/user', project), {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: {
      apikey: credentials.key,
      Authorization: 'Bearer ' + accessToken,
      Accept: 'application/json'
    }
  });
}

async function supabaseServiceUpstream(path, body, method = 'POST') {
  const credentials = getSupabaseServiceCredentials();
  const project = getSupabaseProjectUrl();
  if (!credentials) throw new Error('Supabase service credentials are not configured');
  const headers = { apikey: credentials.key, Accept: 'application/json' };
  if (credentials.authorization) headers.Authorization = credentials.authorization;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(path, project), {
    method, redirect: 'error', signal: AbortSignal.timeout(8000), headers,
    ...(body !== undefined ? {body: JSON.stringify(body)} : {})
  });
}
// Only these SDK session operations are relayed. No arbitrary upstream URLs.
const sdkSessionPath = '/api/auth/sdk';
app.use(sdkSessionPath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.vary('Origin');
  const origin = req.get('Origin');
  if (!origin || origin !== process.env.ONIKA_WEB_ORIGIN?.trim()) {
    return res.status(403).json({error: 'origin_not_allowed'});
  }
  res.set('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET, POST');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    return res.sendStatus(204);
  }
  next();
});
function sdkBearer(req) {
  const header = req.get('Authorization') || '';
  return header.length <= 8192 ? /^Bearer ([A-Za-z0-9._-]+)$/i.exec(header)?.[1] : undefined;
}
async function sdkSessionReply(res, path, options) {
  try {
    const upstream = await sessionUpstream(path, options);
    if (upstream.status === 204) return res.status(204).end();
    const data = await upstream.json();
    return res.status(upstream.status).json(data);
  } catch {
    return res.status(502).json({code: 'auth_server_unavailable', message: 'Supabase auth unavailable'});
  }
}
app.get(`${sdkSessionPath}/user`, (req, res) => {
  const token = sdkBearer(req);
  if (!token) return res.status(401).json({message:'Authorization required'});
  return sdkSessionReply(res, '/auth/v1/user', {token, method:'GET'});
});
app.post(`${sdkSessionPath}/refresh`, express.json({limit:'8kb'}), (req, res) => {
  const refresh = req.body?.refresh_token;
  if (typeof refresh !== 'string' || !refresh || refresh.length > 4096) {
    return res.status(400).json({message:'Invalid refresh token'});
  }
  return sdkSessionReply(res, '/auth/v1/token?grant_type=refresh_token', {body:{refresh_token:refresh}});
});
app.post(`${sdkSessionPath}/logout-local`, (req, res) => {
  const token = sdkBearer(req);
  if (!token) return res.status(401).json({message:'Authorization required'});
  return sdkSessionReply(res, '/auth/v1/logout?scope=local', {token});
});
app.use(sdkSessionPath, (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  return res.status(err.type === 'entity.too.large' ? 413 : 400).json({message:'Invalid request body'});
});
app.use(sdkSessionPath, (_req, res) => res.status(404).json({message:'Unknown session operation'}));

function sessionUser(user) {
  if (typeof user?.id !== 'string' || !user.id) return null;
  return {id: user.id, nickname: typeof user.user_metadata?.nickname === 'string' ? user.user_metadata.nickname : ''};
}
function sessionTokens(body, until) {
  if (typeof body?.access_token !== 'string' || !body.access_token || typeof body?.refresh_token !== 'string' || !body.refresh_token) return null;
  return {access: body.access_token, refresh: body.refresh_token, until};
}
app.use(sessionPath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.vary('Origin');
  const origin = req.get('Origin');
  const configured = process.env.ONIKA_WEB_ORIGIN?.trim();
  if (!origin || origin !== configured) return res.status(403).json({error: 'origin_not_allowed'});
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    return res.sendStatus(204);
  }
  if (req.method !== 'POST') return res.sendStatus(405);
  if (!req.is('application/json')) return res.sendStatus(415);
  next();
});
app.use(sessionPath, express.json({limit: '8kb'}));
app.post(`${sessionPath}/login`, async (req, res) => {
  const key = sessionKey();
  if (!key) return res.status(503).json({error: 'session_not_configured'});
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = req.body?.password;
  if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024) {
    return res.status(400).json({error: 'invalid_input'});
  }
  try {
    const upstream = await sessionUpstream('/auth/v1/token?grant_type=password', {body: {email, password}});
    if (upstream.status === 429) return res.status(429).json({error: 'too_many_attempts'});
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      if (body?.error_code === 'email_not_confirmed') return res.status(400).json({error: 'email_not_confirmed'});
      if (body?.error_code === 'invalid_credentials' || body?.error === 'invalid_grant') return res.status(400).json({error: 'invalid_credentials'});
      return res.status(502).json({error: 'auth_unavailable'});
    }
    const user = sessionUser(body?.user);
    const data = sessionTokens(body, Date.now() + 7 * 86400000);
    if (!user || !data || !writeSession(res, key, data)) return res.status(502).json({error: 'session_unavailable'});
    return res.json({user});
  } catch { return res.status(502).json({error: 'auth_unavailable'}); }
});
async function currentSession(data) {
  if (!data) return null;
  const profile = await sessionUpstream('/auth/v1/user', {token: data.access, method: 'GET'});
  if (profile.ok) {
    const user = sessionUser(await profile.json());
    if (!user) throw new Error('Missing Supabase user');
    return {user, data, rotated: false};
  }
  if (![401, 403].includes(profile.status)) throw new Error('Supabase user unavailable');
  const upstream = await sessionUpstream('/auth/v1/token?grant_type=refresh_token', {body: {refresh_token: data.refresh}});
  const body = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    if (['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found', 'session_expired', 'user_not_found'].includes(body?.error_code)) return null;
    throw new Error('Supabase refresh unavailable');
  }
  const updated = sessionTokens(body, data.until);
  const user = sessionUser(body?.user);
  if (!updated || !user) throw new Error('Missing refreshed session');
  return {user, data: updated, rotated: true};
}
app.post(`${sessionPath}/me`, async (req, res) => {
  const key = sessionKey();
  if (!key) return res.status(503).json({error: 'session_not_configured'});
  const data = readSession(req, key);
  try {
    const active = await currentSession(data);
    if (!active) return res.json({user: null});
    if (active.rotated && !writeSession(res, key, active.data)) return res.status(502).json({error: 'session_unavailable'});
    return res.json({user: active.user});
  } catch { return res.status(502).json({error: 'session_unavailable'}); }
});
app.post(`${sessionPath}/logout`, async (req, res) => {
  const key = sessionKey();
  if (!key) return res.status(503).json({error: 'session_not_configured'});
  try {
    const active = await currentSession(readSession(req, key));
    if (active) {
      const upstream = await sessionUpstream('/auth/v1/logout?scope=local', {token: active.data.access});
      if (!upstream.ok && ![401, 403, 404].includes(upstream.status)) {
        if (active.rotated) writeSession(res, key, active.data);
        return res.status(502).json({error: 'logout_unavailable'});
      }
    }
    clearSession(res);
    return res.json({user: null});
  } catch { return res.status(502).json({error: 'logout_unavailable'}); }
});
// Read-only user data. Reuse the verified cookie session and Supabase RLS.
const personalListStatuses = new Set(['all', 'watching', 'planned', 'completed', 'favorite', 'dropped']);
const personalProfileFields = 'public_id,name,avatar_url,xp,coins,minutes_watched,episodes_watched';
const personalListPageSize = 50;
function sessionDataRoute(handler) {
  return async (req, res) => {
    const key = sessionKey();
    if (!key) return res.status(503).json({error: 'session_not_configured'});
    try {
      const active = await currentSession(readSession(req, key));
      if (!active) return res.status(401).json({error: 'session_required'});
      if (active.rotated && !writeSession(res, key, active.data)) {
        return res.status(502).json({error: 'session_unavailable'});
      }
      return await handler(req, res, active);
    } catch {
      return res.status(502).json({error: 'user_data_unavailable'});
    }
  };
}
async function sessionReadRows(active, table, params) {
  const response = await sessionUpstream(`/rest/v1/${table}?${params}`, {
    token: active.data.access, method: 'GET'
  });
  if (!response.ok) throw new Error('Supabase data unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Unexpected Supabase response');
  return rows;
}
async function readOwnProfile(_req, res, active, fields = personalProfileFields) {
  const params = new URLSearchParams({select: fields, id: `eq.${active.user.id}`, limit: '1'});
  const [profile = null] = await sessionReadRows(active, 'users', params);
  return res.json({profile});
}
async function readOwnList(req, res, active) {
  const status = req.body?.status ?? 'all';
  const offset = req.body?.offset ?? 0;
  if (!personalListStatuses.has(status) || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
    return res.status(400).json({error: 'invalid_input'});
  }
  const params = new URLSearchParams({select: 'anime_id,status,rating', user_id: `eq.${active.user.id}`,
    order: 'id.asc', limit: String(personalListPageSize + 1), offset: String(offset)});
  if (status !== 'all') params.set('status', `eq.${status}`);
  const rows = await sessionReadRows(active, 'user_lists', params);
  return res.json({items: rows.slice(0, personalListPageSize),
    nextOffset: rows.length > personalListPageSize && offset + personalListPageSize <= 100000
      ? offset + personalListPageSize : null});
}
app.post(`${sessionPath}/profile`, sessionDataRoute(readOwnProfile));
app.post(`${sessionPath}/my-list`, sessionDataRoute(readOwnList));

// Transition for the existing Supabase SDK login. Cookie endpoints remain separate.
const personalPath = '/api/personal';
const interfaceProfileFields = personalProfileFields +
  ',unlocked_achievements,active_banner,active_frame,active_title,active_effect,active_badge';
const personalRateLimitRules = Object.freeze({
  '/player-progress': {limit: 60, windowMs: 60000},
  '/player-progress-save': {limit: 120, windowMs: 60000},
  '/player-xp-submit': {limit: 30, windowMs: 60000}
});
async function personalRateLimitRetryMs(userId, route) {
  const rule = personalRateLimitRules[route];
  if (!rule) return 0;

  const response = await supabaseServiceUpstream('/rest/v1/rpc/oa_api_rate_limit_consume_server', {
    p_key: userId + ':' + route,
    p_limit: rule.limit,
    p_window_ms: rule.windowMs
  });
  if (!response.ok) throw new Error('Personal API rate limiter unavailable');

  const result = await response.json().catch(() => null);
  if (!result || typeof result.allowed !== 'boolean') {
    throw new Error('Invalid personal API rate limiter response');
  }
  if (result.allowed) return 0;
  return Number.isSafeInteger(result.retry_after_ms)
    ? Math.max(1000, result.retry_after_ms)
    : rule.windowMs;
}
app.use(personalPath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.vary('Origin');
  const origin = req.get('Origin');
  if (!origin || origin !== process.env.ONIKA_WEB_ORIGIN?.trim()) {
    return res.status(403).json({error: 'origin_not_allowed'});
  }
  res.set('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    return res.sendStatus(204);
  }
  if (req.method !== 'POST') return res.sendStatus(405);
  if (!req.is('application/json')) return res.status(415).json({error: 'invalid_input'});
  next();
});
const personalSmallJson = express.json({limit: '2kb', inflate: false});
const personalXPJson = express.json({limit: '8kb', inflate: false});
const personalProgressJson = express.json({limit: '48kb', inflate: false});
app.use(personalPath, (req, res, next) => {
  if (req.path === '/player-progress-save') return personalProgressJson(req, res, next);
  if (req.path === '/player-xp-submit') return personalXPJson(req, res, next);
  return personalSmallJson(req, res, next);
});
function personalReadRoute(handler) {
  return async (req, res) => {
    const header = req.get('Authorization') || '';
    const match = header.length <= 8192 && /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(header);
    if (!match) return res.status(401).json({error: 'session_required'});
    const access = match[1];
    try {
      const check = await supabaseAuthUpstream(access);
      if ([401, 403].includes(check.status)) return res.status(401).json({error: 'session_required'});
      if (!check.ok) return res.status(502).json({error: 'user_data_unavailable'});
      const user = sessionUser(await check.json());
      if (!user) return res.status(502).json({error: 'user_data_unavailable'});
      const route = req.path.slice(personalPath.length) || '/';
      const retryMs = await personalRateLimitRetryMs(user.id, route);
      if (retryMs > 0) {
        res.set('Retry-After', String(Math.ceil(retryMs / 1000)));
        return res.status(429).json({error: 'rate_limited', retry_after_ms: retryMs});
      }
      return await handler(req, res, {user, data: {access}});
    } catch (error) {
      // Never log tokens or request bodies. Keep the route and error class for diagnosis.
      console.error('Personal API failure:', req.path, error?.code || error?.name || 'unknown');
      return res.status(502).json({error: 'user_data_unavailable'});
    }
  };
}
app.post(`${personalPath}/profile`, personalReadRoute((req, res, active) =>
  readOwnProfile(req, res, active, interfaceProfileFields)));
app.post(`${personalPath}/my-list`, personalReadRoute(readOwnList));

function personalAnimeId(value) {
  const id = Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^(?:shikimori_)?[1-9]\d{0,14}$/.test(id) ? id : null;
}

function personalListEntryParams(active, id, select = 'id') {
  return new URLSearchParams({select, user_id: `eq.${active.user.id}`, anime_id: `eq.${id}`});
}

async function writePersonalList(active, params, method, body) {
  const response = await sessionUpstream(`/rest/v1/user_lists?${params}`, {
    token: active.data.access, method, body,
    prefer: method === 'POST'
      ? 'resolution=ignore-duplicates,return=representation'
      : 'return=representation'
  });
  if (!response.ok) throw new Error('List write failed');
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Unexpected list write response');
  return rows;
}

app.post(`${personalPath}/my-list-entry`, personalReadRoute(async (req, res, active) => {
  const id = personalAnimeId(req.body?.animeId);
  if (!id) return res.status(400).json({error: 'invalid_input'});
  const params = personalListEntryParams(active, id, 'status,rating');
  params.set('limit', '2');
  const rows = await sessionReadRows(active, 'user_lists', params);
  if (rows.length > 1) throw new Error('Duplicate list entry');
  return res.json({entry: rows[0] ?? null});
}));

app.post(`${personalPath}/my-list-status`, personalReadRoute(async (req, res, active) => {
  const {animeId, action, status} = req.body ?? {};
  const id = personalAnimeId(animeId);
  if (!id || !['add', 'set', 'remove'].includes(action) ||
      (action !== 'remove' && (status === 'all' || !personalListStatuses.has(status)))) {
    return res.status(400).json({error: 'invalid_input'});
  }
  const owned = personalListEntryParams(active, id);
  if (action === 'remove') {
    await writePersonalList(active, owned, 'DELETE');
    return res.json({ok: true});
  }
  if (action === 'add') {
    const params = new URLSearchParams({select: 'id', on_conflict: 'user_id,anime_id'});
    const rows = await writePersonalList(active, params, 'POST', {user_id: active.user.id, anime_id: id, status});
    if (rows.length) return res.json({ok: true});
    // A concurrent rating may have created the row; change only its status.
  }
  const rows = await writePersonalList(active, owned, 'PATCH', {status});
  if (!rows.length) return res.status(409).json({error: 'list_reload_required'});
  return res.json({ok: true});
}));

app.post(`${personalPath}/my-list-rating`, personalReadRoute(async (req, res, active) => {
  const {animeId, rating} = req.body ?? {};
  const id = personalAnimeId(animeId);
  if (!id || (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5))) {
    return res.status(400).json({error: 'invalid_input'});
  }
  const owned = personalListEntryParams(active, id);
  const patch = () => writePersonalList(active, owned, 'PATCH', {rating});
  if ((await patch()).length || rating === null) return res.json({ok: true, rating});

  // Preserve the old behavior: a first rating adds the title to Planned.
  // No merge: an existing row's status must never be reset by rating a title.
  const params = new URLSearchParams({select: 'id', on_conflict: 'user_id,anime_id'});
  const inserted = await writePersonalList(active, params, 'POST', {
    user_id: active.user.id, anime_id: id, status: 'planned', rating
  });
  if (!inserted.length && !(await patch()).length) {
    return res.status(409).json({error: 'list_reload_required'});
  }
  return res.json({ok: true, rating});
}));
const personalProgressFields = 'anime_id,release_key,ordinal,played_ms,done,payload';
function personalProgressRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const id = (value, pattern) => {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    const text = String(value);
    return pattern.test(text) ? text : '';
  };
  const animeId = personalAnimeId(row.animeId);
  const releaseKey = id(row.releaseKey, /^[a-zA-Z0-9_.-]{1,180}$/);
  const ordinal = id(row.ordinal, /^\d{1,6}(?:\.\d{1,6})?$/);
  const {updated, position, duration, done} = row;
  if (!animeId || !releaseKey || !ordinal || !Number.isSafeInteger(updated) || updated <= 0 ||
      !Number.isFinite(position) || position < 0 || position > 86400 ||
      !Number.isFinite(duration) || duration < 0 || duration > 86400 || typeof done !== 'boolean') return null;
  const image = value => {
    if (typeof value !== 'string' || value.length > 600) return '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 600 ? url.href : '';
    } catch { return ''; }
  };
  const title = typeof row.title === 'string'
    ? Array.from(row.title.replace(/[\u0000-\u001f\u007f\ud800-\udfff]/gu, '')).slice(0, 240).join('').trim()
    : '';
  const payload = {position, duration, title: title || 'Аниме',
    releaseId: id(row.releaseId, /^[1-9]\d{0,14}$/), shikimoriId: id(row.shikimoriId, /^[1-9]\d{0,14}$/),
    poster: image(row.poster), episodeImage: image(row.episodeImage),
    kind: id(row.kind, /^[a-z_]{1,32}$/), status: id(row.status, /^[a-z_]{1,32}$/),
    total: Number.isInteger(row.total) && row.total > 0 && row.total <= 100000 ? row.total : null};
  return {anime_id: animeId, release_key: releaseKey, ordinal, played_ms: updated, done, payload};
}
function personalProgressToClient(row) {
  if (!row || typeof row !== 'object') return null;
  const clean = personalProgressRow({...row.payload, animeId: row.anime_id, releaseKey: row.release_key,
    ordinal: row.ordinal, updated: row.played_ms, done: row.done});
  if (!clean) return null;
  // The database keeps its completion flag sticky (done = old.done OR new.done).
  // During a replay, the payload timestamp/position advances while that flag remains true.
  // Expose completion only when the latest saved position is still at the episode end.
  const position = Number(clean.payload.position);
  const duration = Number(clean.payload.duration);
  const isComplete = clean.done && Number.isFinite(position) && Number.isFinite(duration) &&
    duration > 0 && position >= duration - Math.max(1, duration * 0.001);
  return {...clean.payload, animeId: clean.anime_id, releaseKey: clean.release_key,
    ordinal: clean.ordinal, updated: clean.played_ms, done: isComplete};
}

app.post(`${personalPath}/player-progress`, personalReadRoute(async (_req, res, active) => {
  // active.user.id comes only from the verified Supabase access token.
  // The browser cannot supply a user id or a query filter for this service-role request.
  const params = new URLSearchParams({
    select: personalProgressFields,
    user_id: 'eq.' + active.user.id,
    order: 'played_ms.desc,anime_id.asc,release_key.asc,ordinal.asc',
    limit: '600'
  });
  const result = await supabaseServiceUpstream('/rest/v1/onika_player_progress?' + params.toString(), undefined, 'GET');
  if (!result.ok) {
    console.error('Player progress read failed:', result.status);
    return res.status(502).json({error: 'player_progress_unavailable'});
  }
  const rows = await result.json().catch(() => null);
  if (!Array.isArray(rows)) return res.status(502).json({error: 'player_progress_unavailable'});
  return res.json({items: rows.map(personalProgressToClient).filter(Boolean), serverTime: Date.now()});
}));
app.post(`${personalPath}/player-progress-save`, personalReadRoute(async (req, res, active) => {
  const batch = req.body?.items;
  if (!Array.isArray(batch) || !batch.length || batch.length > 12) {
    return res.status(400).json({error: 'invalid_input'});
  }
  const seen = new Set();
  const items = [];
  const latestAcceptedTimestamp = Date.now() + 120000;
  for (const item of batch) {
    // The client timestamp is translated to server time using the offset from the latest pull.
    // The database only accepts a newer timestamp, so an old offline snapshot cannot overwrite newer progress.
    const row = personalProgressRow(item);
    if (!row || row.played_ms > latestAcceptedTimestamp) {
      return res.status(400).json({error: 'invalid_input'});
    }
    const key = JSON.stringify([row.anime_id, row.release_key, row.ordinal]);
    if (seen.has(key)) return res.status(400).json({error: 'invalid_input'});
    seen.add(key);
    items.push(row);
  }
  // p_uid is not accepted from the browser. It comes only from the JWT verified
  // by personalReadRoute, and the database RPC is executable by service_role only.
  const result = await supabaseServiceUpstream('/rest/v1/rpc/oa_player_progress_save_server', {
    p_uid: active.user.id,
    p_items: items
  });
  if (!result.ok) {
    console.error('Player progress write failed:', result.status);
    return res.status(502).json({error: 'player_progress_unavailable'});
  }
  const rows = await result.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length !== items.length) {
    return res.status(502).json({error: 'player_progress_unavailable'});
  }
  const saved = rows.map(personalProgressToClient);
  if (saved.some(row => !row)) return res.status(502).json({error: 'player_progress_unavailable'});
  return res.json({items: saved, serverTime: Date.now()});
}));
app.post(`${personalPath}/player-xp-submit`, personalReadRoute(async (req, res, active) => {
  res.set('Cache-Control', 'no-store');
  const body = req.body;
  const pBatch = body?.p_batch;
  const pAnime = body?.p_anime;
  const pEpisode = body?.p_ep;
  const pDuration = body?.p_duration;
  const pSpans = body?.p_spans;
  const pSkips = body?.p_skips;
  const pMilliseconds = body?.p_ms;

  const isInteger = Number.isSafeInteger;
  const isPairArray = (value, maxLength) => Array.isArray(value) && value.length <= maxLength &&
    value.every(pair => Array.isArray(pair) && pair.length === 2 &&
      pair.every(Number.isSafeInteger) && pair[0] >= 0 && pair[1] > pair[0] && pair[1] <= pDuration);

  if (typeof pBatch !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pBatch) ||
      !isInteger(pAnime) || pAnime <= 0 || pAnime > 999999999999999 ||
      !isInteger(pEpisode) || pEpisode < 1 || pEpisode > 10000 ||
      !isInteger(pDuration) || pDuration < 100 || pDuration > 216000 ||
      !Array.isArray(pSpans) || pSpans.length < 1 || pSpans.length > 64 ||
      !isPairArray(pSpans, 64) ||
      !Array.isArray(pSkips) || pSkips.length > 4 || !isPairArray(pSkips, 4) ||
      !isInteger(pMilliseconds) || pMilliseconds < 0 || pMilliseconds > 120000) {
    return res.status(400).json({error: 'invalid_playback'});
  }

  let metadata;
  try {
    metadata = await getXPAnimeMetadata(pAnime);
  } catch (error) {
    console.warn('XP anime metadata lookup:', error.name);
    return res.status(503).json({error: 'anime_metadata_unavailable'});
  }
  if (!metadata) return res.status(404).json({error: 'anime_not_found'});
  if (!metadata.episodes || !metadata.durationMinutes || !metadata.kind ||
      pEpisode > metadata.episodes || (metadata.kind === 'movie' && pEpisode !== 1)) {
    return res.status(422).json({error: 'episode_not_eligible'});
  }

  const actualDurationSeconds = pDuration / 10;
  const expectedDurationSeconds = metadata.durationMinutes * 60;
  const durationToleranceSeconds = Math.max(90, expectedDurationSeconds * 0.35);
  if (Math.abs(actualDurationSeconds - expectedDurationSeconds) > durationToleranceSeconds) {
    return res.status(422).json({error: 'duration_mismatch'});
  }

  let upstream;
  try {
    upstream = await supabaseServiceUpstream('/rest/v1/rpc/oa_xp_submit_server', {
      p_uid: active.user.id,
      p_batch: pBatch,
      p_anime: pAnime,
      p_ep: pEpisode,
      p_duration: pDuration,
      p_spans: pSpans,
      p_skips: pSkips,
      p_ms: pMilliseconds,
      p_film: metadata.kind === 'movie',
      p_total: metadata.kind !== 'movie' && metadata.status === 'released' ? metadata.episodes : null
    });
  } catch (error) {
    console.error('XP service configuration:', error.message);
    return res.status(503).json({error: 'xp_service_not_configured'});
  }

  const result = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    console.error('XP database submit failed:', result?.code || upstream.status);
    if ([401, 403].includes(upstream.status)) {
      return res.status(503).json({error: 'xp_service_not_configured'});
    }
    if (upstream.status === 400 && ['22023', '22003', '22007'].includes(result?.code)) {
      return res.status(400).json({error: 'invalid_playback'});
    }
    return res.status(502).json({error: 'xp_submit_unavailable'});
  }
  if (!result || typeof result !== 'object' || !result.state) {
    return res.status(502).json({error: 'xp_submit_unavailable'});
  }
  if (result.rate_limited === true) {
    const retryMs = Number.isSafeInteger(result.retry_after_ms)
      ? Math.max(1000, Math.min(30000, result.retry_after_ms)) : 15000;
    res.set('Retry-After', String(Math.ceil(retryMs / 1000)));
    return res.status(429).json({error: 'rate_limited', retry_after_ms: retryMs});
  }
  return res.json(result);
}));

app.use(personalPath, (_req, res) => res.status(404).json({error: 'not_found'}));
app.use(personalPath, (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.status === 413) return res.status(413).json({error: 'invalid_input'});
  if (err.status === 400 || err.status === 415) return res.status(err.status).json({error: 'invalid_input'});
  return res.status(500).json({error: 'user_data_unavailable'});
});
app.use(sessionPath, (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') return res.status(413).json({error: 'invalid_input'});
  if (err.type === 'entity.parse.failed') return res.status(400).json({error: 'invalid_input'});
  return res.status(500).json({error: 'session_unavailable'});
});

app.use(cors({ origin: true }));
app.use(express.json({ limit: '100kb' }));

function requireConfig(res) {
  if (!pool) {
    res.status(500).json({ error: 'DATABASE_URL is not configured' });
    return false;
  }
  return true;
}

function sidFrom(value) {
  const sid = Number(value);
  if (!Number.isSafeInteger(sid) || sid <= 0) {
    throw new Error('Invalid shikimori_id');
  }
  return sid;
}

function cleanText(value) {
  return String(value || '')
    .replace(/\\[\\[[^\\]]*\\]\\]/g, '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

function imageUrl(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    return value.startsWith('http') ? value : `https://shikimori.io${value}`;
  }
  return value.original || value.preview || value.x96 || null;
}

function toRow(anime, screenshots = []) {
  const id = sidFrom(anime?.id);
  const aired = anime?.aired_on ? String(anime.aired_on).slice(0, 4) : null;
  const images = anime?.image || {};

  return {
    shikimori_id: id,
    title_en: anime?.name || null,
    title_ru: anime?.russian || anime?.name || null,
    description: cleanText(anime?.description) || null,
    rating: anime?.score == null ? null : Number(anime.score),
    episodes: anime?.episodes == null ? null : Number(anime.episodes),
    release_year: aired ? Number(aired) : null,
    status: anime?.status || null,
    genres: Array.isArray(anime?.genres)
      ? anime.genres.map(x => x?.russian || x?.name).filter(Boolean)
      : [],
    screenshots: screenshots.map(imageUrl).filter(Boolean),
    poster_path: imageUrl(images.original || images.preview || images.x96),
    banner_path: null,
    source: 'shikimori',
    fetched_at: new Date().toISOString()
  };
}

async function readRows(ids) {
  if (!ids.length) return [];
  const { rows } = await pool.query(
    'SELECT shikimori_id::double precision AS shikimori_id, title_en, title_ru, description, rating, episodes, release_year, status, genres, screenshots, poster_path, banner_path, source, fetched_at FROM public.anime_catalog WHERE shikimori_id = ANY($1::bigint[]) ORDER BY shikimori_id',
    [ids]
  );
  return rows;
}

async function upsertRows(rows, seedOnly = false) {
  if (!rows.length) return;
  const deduplicated = [...new Map(rows.map(row => [row.shikimori_id, row])).values()];
  // These SQL fragments are constants, never derived from request data.
  const conflict = seedOnly ? 'DO NOTHING' : `DO UPDATE SET
      title_en = EXCLUDED.title_en,
      title_ru = EXCLUDED.title_ru,
      description = EXCLUDED.description,
      rating = EXCLUDED.rating,
      episodes = EXCLUDED.episodes,
      release_year = EXCLUDED.release_year,
      status = EXCLUDED.status,
      genres = EXCLUDED.genres,
      screenshots = EXCLUDED.screenshots,
      poster_path = EXCLUDED.poster_path,
      banner_path = EXCLUDED.banner_path,
      source = EXCLUDED.source,
      fetched_at = EXCLUDED.fetched_at`;
  await pool.query(`
    INSERT INTO public.anime_catalog (shikimori_id, title_en, title_ru, description, rating, episodes, release_year, status, genres, screenshots, poster_path, banner_path, source, fetched_at)
    SELECT shikimori_id, title_en, title_ru, description, rating, episodes, release_year, status, genres, screenshots, poster_path, banner_path, source, fetched_at
    FROM jsonb_populate_recordset(NULL::public.anime_catalog, $1::jsonb)
    ON CONFLICT (shikimori_id) ${conflict}
  `, [JSON.stringify(deduplicated)]);
}

async function readCatalogPage(cacheKey) {
  const { rows } = await pool.query(
    'SELECT payload, fetched_at FROM public.shikimori_catalog_cache WHERE cache_key = $1',
    [cacheKey]
  );
  return rows[0] || null;
}

async function saveCatalogPage(cacheKey, payload) {
  await pool.query(`
    INSERT INTO public.shikimori_catalog_cache (cache_key, payload, fetched_at)
    VALUES ($1, $2::jsonb, now())
    ON CONFLICT (cache_key) DO UPDATE
    SET payload = EXCLUDED.payload, fetched_at = EXCLUDED.fetched_at
  `, [cacheKey, JSON.stringify(payload)]);
}

function isTransientShikimoriError(error) {
  const match = /Shikimori (\d{3})/.exec(String(error?.message || ''));
  if (!match) return true; // Network errors and timeouts are transient.
  const status = Number(match[1]);
  return status === 429 || status >= 500;
}

async function shiki(path) {
  const normalizedPath = String(path).replace(/^\/+/, '');
  const url = new URL(`${SHIKIMORI_API}/${normalizedPath}`);
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'OnikaAnime/1.0'
    }
  });

  if (!response.ok) {
    throw new Error(`Shikimori ${response.status}`);
  }
  return response.json();
}

function validCatalogPath(path) {
  let url;
  try {
    const normalizedPath = String(path).replace(/^\/+/, '');
    url = new URL(`${SHIKIMORI_API}/${normalizedPath}`);
  } catch {
    return false;
  }

  if (url.origin !== new URL(SHIKIMORI_API).origin) return false;
  return /^\/api\/animes(?:\/\d+)?(?:\/screenshots)?$/.test(url.pathname);
}

app.get('/api/anime/:id', async (req, res) => {
  if (!requireConfig(res)) return;

  let id;
  try {
    id = sidFrom(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Invalid id' });
  }

  const cachePromise = readRows([id]);
  const shikiPromise = Promise.all([
    shiki(`/animes/${id}`),
    shiki(`/animes/${id}/screenshots`).catch(error => {
      console.error('Anime screenshots error:', error);
      return [];
    })
  ]);
  const [cacheResult, shikiResult] = await Promise.allSettled([cachePromise, shikiPromise]);
  const cached = cacheResult.status === 'fulfilled' ? cacheResult.value?.[0] : null;
  if (cacheResult.status === 'rejected') console.error('Anime PostgreSQL read error:', cacheResult.reason);
  const fetchedAt = cached?.fetched_at ? Date.parse(cached.fetched_at) : 0;
  const fresh = Boolean(cached && fetchedAt && Date.now() - fetchedAt < CACHE_TTL_MS);
  if (shikiResult.status === 'fulfilled') {
    const [anime, screenshots] = shikiResult.value;
    const row = toRow(anime, Array.isArray(screenshots) ? screenshots : []);
    void upsertRows([row]).catch(error => console.error('Anime background save error:', error));
    return res.json(row);
  }
  console.error('Anime Shikimori error:', shikiResult.reason);
  if (cached && isTransientShikimoriError(shikiResult.reason)) return res.json({ ...cached, stale: true });
  const status = /Shikimori 404/.test(String(shikiResult.reason?.message || '')) ? 404 : 502;
  return res.status(status).json({ error: status === 404 ? 'Anime not found' : 'Anime unavailable' });
});

// Only public image fields; do not fetch user-provided URLs on the server.
const imageTables = Object.freeze({anime_images: 'public.anime_images', anime_imeges: 'public.anime_imeges'});
let imageSourceQuery;
async function resolveImageTable() {
  const configured = process.env['ONIKA_IMAGE_TABLE']?.trim();
  if (configured && !Object.hasOwn(imageTables, configured)) throw new Error('Unknown image table');
  const candidates = configured ? [configured] : Object.keys(imageTables);
  for (const candidate of candidates) {
    const {rows: [row]} = await pool.query('SELECT to_regclass($1) IS NOT NULL AS exists', [imageTables[candidate]]);
    if (row?.exists) return imageTables[candidate];
  }
  throw new Error('Missing catalog image table');
}
function imageSource() {
  if (!imageSourceQuery) imageSourceQuery = resolveImageTable().catch(error => { imageSourceQuery = null; throw error; });
  return imageSourceQuery;
}
function publicImageUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return '';
  try {
    const base = new URL(process.env['ONIKA_IMAGE_BASE_URL']?.trim() || 'https://relaxdev.ru/');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return '';
    const url = new URL(value.trim(), base);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
const imageWriteAttempts = new Map();
function validKitsuBannerUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    const hostAllowed = url.hostname === 'media.kitsu.io' || url.hostname === 'media.kitsu.app';
    return url.protocol === 'https:' && hostAllowed && !url.username && !url.password &&
      !url.port && !url.search && !url.hash ? url.href : '';
  } catch { return ''; }
}
app.post('/api/anime-images', async (req, res) => {
  if (!requireConfig(res)) return;
  res.set('Cache-Control', 'no-store');
  const origin = req.get('Origin');
  const configuredOrigin = (process.env.ONIKA_WEB_ORIGIN || '').trim();
  if (!origin || !configuredOrigin || origin !== configuredOrigin) {
    return res.status(403).json({error: 'origin_not_allowed'});
  }
  if (!req.is('application/json')) return res.status(415).json({error: 'invalid_input'});
  const now = Date.now();
  const client = String(req.ip || '').slice(0, 100);
  const recent = imageWriteAttempts.get(client) || [];
  const active = recent.filter(time => now - time < 60000);
  if (active.length >= 30) return res.status(429).json({error: 'rate_limited'});
  active.push(now);
  imageWriteAttempts.set(client, active);
  if (imageWriteAttempts.size > 2000) {
    for (const [key, times] of imageWriteAttempts) {
      if (!times.some(time => now - time < 60000)) imageWriteAttempts.delete(key);
    }
  }

  const id = req.body?.shikimori_id;
  const banner = validKitsuBannerUrl(req.body?.banner_url);
  if (!Number.isSafeInteger(id) || id <= 0 || !banner) {
    return res.status(400).json({error: 'invalid_image'});
  }
  try {
    await pool.query(`
      INSERT INTO public.anime_images (shikimori_id, banner_url, updated_at)
      VALUES ($1, $2, now())
      ON CONFLICT (shikimori_id) DO UPDATE
      SET banner_url = EXCLUDED.banner_url, updated_at = EXCLUDED.updated_at
    `, [id, banner]);
    return res.status(204).end();
  } catch (error) {
    console.error('Anime image save:', error.code || 'unknown');
    return res.status(502).json({error: 'anime_images_unavailable'});
  }
});

app.get('/api/anime-images', async (req, res) => {
  if (!requireConfig(res)) return;
  const raw = req.query.ids;
  if (typeof raw !== 'string' || raw.length > 1600 || !/^\d+(?:,\d+)*$/.test(raw)) {
    return res.status(400).json({error: 'invalid_ids'});
  }
  const ids = [...new Set(raw.split(','))];
  if (ids.length > 80 || ids.some(id => !/^[1-9]\d{0,14}$/.test(id))) {
    return res.status(400).json({error: 'invalid_ids'});
  }
  try {
    const table = await imageSource(); // Only constant identifiers from imageTables, never request input.
    const {rows} = await pool.query(`
      SELECT normalized.shikimori_id,
             COALESCE(NULLIF(j->>'poster_url',''), NULLIF(j->>'poster',''), j->>'poster_path') AS poster_url,
             COALESCE(NULLIF(j->>'banner_url',''), NULLIF(j->>'banner',''), j->>'banner_path') AS banner_url
      FROM ${table} AS i
      CROSS JOIN LATERAL (SELECT to_jsonb(i) AS j) AS image
      CROSS JOIN LATERAL (SELECT regexp_replace(btrim(COALESCE(NULLIF(j->>'shikimori_id',''),
          NULLIF(j->>'shikimoriId',''), j->>'anime_id')), '^shikimori_', '') AS shikimori_id) AS normalized
      WHERE normalized.shikimori_id = ANY($1::text[])
    `, [ids]);
    res.set('Cache-Control', 'public, max-age=120');
    return res.json(rows.map(row => ({shikimori_id:row.shikimori_id, poster_url:publicImageUrl(row.poster_url), banner_url:publicImageUrl(row.banner_url)})));
  } catch (error) {
    console.error('Anime images:', error.code || 'unknown');
    return res.status(502).json({error: 'anime_images_unavailable'});
  }
});

// Fallback for the two public JSON routes used by the player. This is not a media proxy.
async function sendAniLibertyJson(path, res) {
  try {
    const result = await fetch('https://aniliberty.top/api/v1' + path, {
      headers: {Accept: 'application/json'}, redirect: 'error', signal: AbortSignal.timeout(15000)
    });
    if (result.status === 404) {
      await result.body?.cancel();
      return res.status(404).json({error: 'release_not_found'});
    }
    if (!result.ok) {
      await result.body?.cancel();
      return res.status(502).json({error: 'aniliberty_unavailable'});
    }
    const data = await result.json();
    return res.json(data);
  } catch (error) {
    console.warn('AniLiberty metadata:', error.name);
    return res.status(502).json({error: 'aniliberty_unavailable'});
  }
}
app.get('/api/aniliberty/search', (req, res) => {
  const query = req.query.query;
  if (typeof query !== 'string' || !query.trim() || query.length > 256) return res.status(400).json({error: 'invalid_query'});
  return sendAniLibertyJson('/app/search/releases?' + new URLSearchParams({query: query.trim()}), res);
});
app.get('/api/aniliberty/release/:key', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const key = req.params.key;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return res.status(400).json({error: 'invalid_release'});
  return sendAniLibertyJson('/anime/releases/' + encodeURIComponent(key), res);
});

// Public AnimeVost metadata adapter. Video files are returned as direct HTTPS URLs; this API does not proxy media.
async function sendAnimeVostJson(endpoint, fields, res) {
  try {
    const upstream = await fetch('https://api.animevost.org/v1/' + endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams(fields).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(12000)
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return res.status(502).json({error: 'animevost_unavailable'});
    }
    const raw = await upstream.text();
    if (raw.length > 2_000_000) return res.status(502).json({error: 'animevost_response_too_large'});
    let data;
    try { data = JSON.parse(raw); } catch {
      return res.status(502).json({error: 'animevost_invalid_response'});
    }
    return res.json(data);
  } catch (error) {
    console.warn('AnimeVost metadata:', error.name, error.code || '', error.message || '');
    return res.status(502).json({error: 'animevost_unavailable'});
  }
}

app.get('/api/animevost/search', (req, res) => {
  const query = req.query.query;
  if (typeof query !== 'string' || query.trim().length < 2 || query.length > 160) {
    return res.status(400).json({error: 'invalid_query'});
  }
  return sendAnimeVostJson('search', {name: query.trim()}, res);
});

app.get('/api/animevost/release/:id', (req, res) => {
  const id = req.params.id;
  if (!/^[1-9]\d{0,9}$/.test(id)) return res.status(400).json({error: 'invalid_release'});
  res.set('Cache-Control', 'no-store');
  return sendAnimeVostJson('playlist', {id}, res);
});

app.get('/api/anime-catalog', async (req, res) => {
  if (!requireConfig(res)) return;

  const ids = String(req.query.ids || '')
    .split(',')
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .slice(0, 100);

  try {
    return res.json(await readRows(ids));
  } catch (error) {
    console.error('Catalog cache read error:', error);
    return res.status(502).json({ error: 'PostgreSQL read failed' });
  }
});

app.get('/api/catalog', async (req, res) => {
  if (!requireConfig(res)) return;
  const rawPath = String(req.query.path || '');
  if (!validCatalogPath(rawPath)) return res.status(400).json({ error: 'Unsupported catalog path' });

  // Параллельно читаем PostgreSQL и запрашиваем Shikimori.
  const [cacheResult, shikiResult] = await Promise.allSettled([
    readCatalogPage(rawPath),
    shiki(rawPath)
  ]);
  const cached = cacheResult.status === 'fulfilled' ? cacheResult.value : null;
  if (cacheResult.status === 'rejected') console.error('Catalog PostgreSQL read error:', cacheResult.reason);
  const data = shikiResult.status === 'fulfilled' ? shikiResult.value : null;
  if (shikiResult.status === 'rejected') console.error('Catalog Shikimori error:', shikiResult.reason);

  const fetchedAt = cached?.fetched_at ? Date.parse(cached.fetched_at) : 0;
  const fresh = Boolean(cached && fetchedAt && Date.now() - fetchedAt < CATALOG_TTL_MS);
  if (data !== null) {
    // Быстро отдаём источник, который уже ответил; обновление каталога
    // и карточек PostgreSQL идёт параллельно в фоне.
    void persistCatalog(rawPath, data).catch(error => console.error('Catalog background save error:', error));
    return res.json(data);
  }
  if (cached && isTransientShikimoriError(shikiResult.reason)) {
    res.set('X-Cache', 'STALE');
    return res.json(cached.payload);
  }
  return res.status(502).json({ error: 'Catalog unavailable' });
});

async function persistCatalog(cacheKey, data) {
  const jobs = [saveCatalogPage(cacheKey, data)];
  if (Array.isArray(data)) {
    const rows = data.filter(item => item?.id).map(item => toRow(item));
    if (rows.length) jobs.push(upsertRows(rows, true));
  }
  const results = await Promise.allSettled(jobs);
  for (const result of results) if (result.status === 'rejected') console.error('Catalog persist error:', result.reason);
}

// Public metadata only: fixed upstream and GraphQL document, no caller-supplied URL or query.
app.get('/api/shikimori-metadata', async (req, res) => {
  const raw = req.query.ids;
  if (typeof raw !== 'string' || raw.length > 800 || !/^[1-9]\d{0,14}(?:,[1-9]\d{0,14}){0,49}$/.test(raw)) {
    return res.status(400).json({error:'invalid_ids'});
  }
  const ids = [...new Set(raw.split(','))];
  const query = 'query ($ids: String!, $limit: Int!) { animes(ids: $ids, limit: $limit) { id rating genres { id name russian } poster { mainUrl originalUrl previewUrl } } }';
  const cacheKey = 'metadata:' + ids.slice().sort((a, b) => Number(a) - Number(b)).join(',');
  let cached = null;
  try {
    cached = await readCatalogPage(cacheKey);
  } catch (error) {
    console.warn('Shikimori metadata cache read:', error.code || error.name);
  }
  try {
    const upstream = await fetch(`${SHIKIMORI_API}/graphql`, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(5500),
      headers:{Accept:'application/json','Content-Type':'application/json'},
      body:JSON.stringify({query,variables:{ids:ids.join(','),limit:ids.length}})
    });
    if (!upstream.ok) { await upstream.body?.cancel(); throw new Error('Metadata HTTP error'); }
    const rows = (await upstream.json())?.data?.animes;
    if (!Array.isArray(rows)) throw new Error('Invalid metadata');
    const selected = new Set(ids);
    const payload = {data:{animes:rows.filter(row => selected.has(String(row?.id)))}};
    void saveCatalogPage(cacheKey, payload).catch(error =>
      console.warn('Shikimori metadata cache save:', error.code || error.name));
    res.set('Cache-Control','public, max-age=60');
    return res.json(payload);
  } catch (error) {
    console.warn('Shikimori metadata:', error.name);
    if (cached && isTransientShikimoriError(error) && cached.payload && Array.isArray(cached.payload?.data?.animes)) {
      res.set('X-Cache','STALE');
      return res.json(cached.payload);
    }
    return res.status(502).json({error:'shikimori_metadata_unavailable'});
  }
});

app.get('/health/xp', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!getSupabaseServiceCredentials()) return res.status(503).json({ok: false, xp: 'not_configured'});
  try {
    getSupabaseProjectUrl();
  } catch {
    return res.status(503).json({ok: false, xp: 'not_configured'});
  }
  return res.json({ok: true, xp: 'ready'});
});

app.get('/health/player-progress', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const serviceCredentials = getSupabaseServiceCredentials();
  const publicApiKey = getSupabasePublicApiKey();
  const configuredOrigin = typeof process.env.ONIKA_WEB_ORIGIN === 'string'
    ? process.env.ONIKA_WEB_ORIGIN.trim() : '';
  let originValid = false;
  try {
    const origin = new URL(configuredOrigin);
    originValid = origin.protocol === 'https:' && !origin.username && !origin.password &&
      !origin.port && origin.pathname === '/' && !origin.search && !origin.hash &&
      origin.origin === configuredOrigin;
  } catch {}
  let projectValid = false;
  try { getSupabaseProjectUrl(); projectValid = true; } catch {}
  const requestOrigin = req.get('Origin');
  const originMatches = requestOrigin ? requestOrigin === configuredOrigin : null;

  let dataApiReachable = false;
  if (serviceCredentials && projectValid) {
    try {
      const probe = await supabaseServiceUpstream(
        '/rest/v1/onika_player_progress?select=user_id&limit=0', undefined, 'GET'
      );
      dataApiReachable = probe.ok;
      if (!probe.ok) await probe.body?.cancel();
    } catch {}
  }

  const ready = Boolean(serviceCredentials && projectValid && originValid && dataApiReachable);
  res.status(ready ? 200 : 503).json({
    ok: ready,
    player_progress: ready ? 'ready' : 'not_ready',
    checks: {
      supabase_url: projectValid,
      supabase_service_key: serviceCredentials ? serviceCredentials.type : false,
      supabase_data_api: dataApiReachable,
      supabase_public_key_for_other_rls_routes: publicApiKey ? publicApiKey.type : false,
      web_origin: originValid,
      request_origin_allowed: originMatches
    }
  });
});

app.get('/health', (_req, res) => res.json({ ok: true, build: 'session-relay-1' }));

app.get('/health/media', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!pool) return res.status(503).json({ok:false, images:'not_configured'});
  try {
    const table = await imageSource();
    const {rows:[row]} = await pool.query('SELECT EXISTS (SELECT 1 FROM ' + table + ' LIMIT 1) AS populated');
    if (!publicImageUrl('check.jpg')) return res.status(503).json({ok:false, images:'invalid_base_url'});
    return res.json({ok:true, images:row.populated ? 'populated' : 'empty'});
  } catch {
    return res.status(503).json({ok:false, images:'unavailable'});
  }
});

app.get('/health/db', async (_req, res) => {
  if (!pool) return res.status(503).json({ ok: false, database: 'not_configured' });
  try {
    await pool.query('SELECT shikimori_id, fetched_at FROM public.anime_catalog LIMIT 0');
    await pool.query('SELECT cache_key, payload, fetched_at FROM public.shikimori_catalog_cache LIMIT 0');
    return res.json({ ok: true, database: 'ready' });
  } catch (error) {
    console.error('DB readiness check:', error.code || 'unknown');
    return res.status(503).json({ ok: false, database: 'unavailable' });
  }
});

// Read-only readiness check; does not create sessions or touch user data.
app.get('/health/supabase', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const failed = (reason) => res.status(503).json({ ok: false, supabase: reason });
  if (!rawUrl || !key) return failed('not_configured');

  let project;
  try {
    project = new URL(rawUrl);
    if (project.protocol !== 'https:' || project.username || project.password || project.port ||
        project.pathname !== '/' || project.search || project.hash) return failed('invalid_config');
    if (!key.startsWith('sb_publishable_')) {
      const parts = key.split('.');
      if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return failed('invalid_config');
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (claims?.role !== 'anon') return failed('invalid_config');
    }
  } catch {
    return failed('invalid_config');
  }

  try {
    const upstream = await fetch(new URL('/auth/v1/settings', project), {
      headers: { apikey: key, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    });
    if (upstream.status === 401 || upstream.status === 403) return failed('key_rejected');
    if (!upstream.ok) return failed('unavailable');
    const settings = await upstream.json();
    if (!settings || typeof settings.external !== 'object' || !settings.external) return failed('unavailable');
    return res.json({ ok: true, supabase: 'ready' });
  } catch {
    return failed('unavailable');
  }
});

app.listen(PORT, () => {
  console.log(`Onika API listening on ${PORT}`);
});
