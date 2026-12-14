import { installTestAuth } from './test-auth.js';
import express from 'express';
import cors from 'cors';
import pg from 'pg';

const app = express();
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

installTestAuth(app, pool);
const testSiteDir = new URL('./onika-test-site/', import.meta.url).pathname;
app.get(/^\/onika-test$/, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.redirect(302, '/onika-test/index.html');
});
app.get(['/onika-test/', '/onika-test/index.html'], (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile('index.html', { root: testSiteDir, cacheControl: false });
});
for (const asset of ['app.js', 'player-preview-worker.js', 'player-sw.js']) {
  app.get('/onika-test/' + asset, (_req, res) => res.sendFile(asset, { root: testSiteDir }));
}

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
    'SELECT ac.* FROM public.anime_catalog AS ac WHERE ac.shikimori_id = ANY($1::bigint[]) ORDER BY ac.shikimori_id',
    [ids]
  );
  return rows.map(row => ({ ...row, shikimori_id: Number(row.shikimori_id) }));
}

async function readCustomImages(ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(`
    SELECT DISTINCT ON (shikimori_id)
      shikimori_id, NULLIF(btrim(poster_url), '') AS poster_url,
      NULLIF(btrim(banner_url), '') AS banner_url
    FROM public.anime_images
    WHERE shikimori_id = ANY($1::bigint[])
    ORDER BY shikimori_id, updated_at DESC, poster_url ASC NULLS LAST,
      banner_url ASC NULLS LAST
  `, [ids]);
  return new Map(rows.map(row => [Number(row.shikimori_id), {
    poster_url: row.poster_url,
    banner_url: row.banner_url
  }]));
}

function withCustomImages(row, images) {
  if (!images) return row;
  return {
    ...row,
    ...images,
    poster_path: images.poster_url || row.poster_path || null,
    banner_path: images.banner_url || row.banner_path || null
  };
}

async function customImagesOrFallback(ids) {
  try {
    return await readCustomImages(ids);
  } catch (error) {
    console.error('Custom anime images read error:', error.code || 'unknown');
    return new Map();
  }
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

async function shiki(path) {
  const normalizedPath = String(path).replace(/^\/+/, '');
  const url = new URL(`${SHIKIMORI_API}/${normalizedPath}`);
  const response = await fetch(url, {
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
  const [cacheResult, shikiResult, imagesResult] = await Promise.allSettled([
    cachePromise, shikiPromise, customImagesOrFallback([id])
  ]);
  const images = imagesResult.status === 'fulfilled' ? imagesResult.value.get(id) : null;
  const cached = cacheResult.status === 'fulfilled' ? cacheResult.value?.[0] : null;
  if (cacheResult.status === 'rejected') console.error('Anime PostgreSQL read error:', cacheResult.reason);
  const fetchedAt = cached?.fetched_at ? Date.parse(cached.fetched_at) : 0;
  const fresh = Boolean(cached && fetchedAt && Date.now() - fetchedAt < CACHE_TTL_MS);
  if (shikiResult.status === 'fulfilled') {
    const [anime, screenshots] = shikiResult.value;
    const row = toRow(anime, Array.isArray(screenshots) ? screenshots : []);
    void upsertRows([row]).catch(error => console.error('Anime background save error:', error));
    return res.json(withCustomImages(fresh ? cached : row, images));
  }
  console.error('Anime Shikimori error:', shikiResult.reason);
  if (cached) return res.json(withCustomImages({ ...cached, stale: true }, images));
  return res.status(502).json({ error: 'Anime cache unavailable' });
});

app.get('/api/anime-catalog', async (req, res) => {
  if (!requireConfig(res)) return;

  const ids = String(req.query.ids || '')
    .split(',')
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .slice(0, 100);

  try {
    const [rows, images] = await Promise.all([readRows(ids), customImagesOrFallback(ids)]);
    const catalog = new Map(rows.map(row => [Number(row.shikimori_id), row]));
    // Return custom images even if a title is not yet cached by Shikimori.
    const keys = [...new Set([...catalog.keys(), ...images.keys()])].sort((a, b) => a - b);
    return res.json(keys.map(id => {
      const row = catalog.get(id);
      const custom = images.get(id);
      // Uncached image-only records are not full catalog cards.
      return row ? withCustomImages(row, custom) : { shikimori_id: id, ...custom };
    }));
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
    return res.json(fresh ? cached.payload : data);
  }
  if (cached) {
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

app.get('/health', (_req, res) => res.json({ ok: true }));

app.get('/health/db', async (_req, res) => {
  if (!pool) return res.status(503).json({ ok: false, database: 'not_configured' });
  try {
    await pool.query('SELECT shikimori_id, fetched_at FROM public.anime_catalog LIMIT 0');
    await pool.query('SELECT cache_key, payload, fetched_at FROM public.shikimori_catalog_cache LIMIT 0');
    await pool.query('SELECT shikimori_id, poster_url, banner_url, updated_at FROM public.anime_images LIMIT 0');
    return res.json({ ok: true, database: 'ready' });
  } catch (error) {
    console.error('DB readiness check:', error.code || 'unknown');
    return res.status(503).json({ ok: false, database: 'unavailable' });
  }
});

app.listen(PORT, () => {
  console.log(`Onika API listening on ${PORT}`);
});
