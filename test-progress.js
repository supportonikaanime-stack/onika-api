function oaSyncProgressRow(row) {
    if (!row || typeof row !== 'object') return null;
    const scalar = value => ['string', 'number'].includes(typeof value) ? String(value) : '';
    const text = (value, limit) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\ud800-\udfff]/gu, '').slice(0, limit).replace(/[\ud800-\udbff]$/u, '') : '';
    const image = value => {
        if (typeof value !== 'string' || !value || value.length > 768) return '';
        try {
            const url = new URL(value, 'https://onika-api-test.relaxdev.ru/');
            return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 768 ? url.href : '';
        } catch { return ''; }
    };
    const animeId = scalar(row.animeId), releaseKey = scalar(row.releaseKey), ordinal = scalar(row.ordinal);
    const updated = Number(row.updated), position = Number(row.position), duration = Number(row.duration ?? 0);
    if (!/^[\w-]{1,80}$/.test(animeId) || !/^[\w.-]{1,160}$/.test(releaseKey) || !/^\d{1,6}(?:\.\d{1,6})?$/.test(ordinal)
        || !Number.isSafeInteger(updated) || updated <= 0 || !Number.isFinite(position) || position < 0 || position > 86400
        || !Number.isFinite(duration) || duration < 0 || duration > 86400 || typeof row.done !== 'boolean' || (!row.done && !position)) return null;
    const shikimoriId = scalar(row.shikimoriId), total = Number(row.total);
    const code = value => /^[a-z_]{1,32}$/i.test(scalar(value)) ? value : undefined;
    return {animeId, releaseKey, ordinal, title:text(row.title, 240), updated, position, duration, done:row.done,
        shikimoriId:/^\d{1,16}$/.test(shikimoriId) ? shikimoriId : '', poster:image(row.poster), episodeImage:image(row.episodeImage),
        kind:code(row.kind), status:code(row.status), total:Number.isInteger(total) && total > 0 && total <= 100000 ? total : undefined};
}
function oaSyncProgressKey(row) { return JSON.stringify([String(row.animeId), String(row.releaseKey), String(row.ordinal)]); }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionSql = `WITH active_session AS (
  SELECT account_id FROM public.test_auth_sessions
  WHERE token_hash = $1 AND account_id = $2::uuid AND expires_at > now()
)`;

export function installTestProgress(router, pool, session) {
    const run = handler => async (req, res) => {
        const token = session(req);
        const expectedAccount = req.get('X-Onika-Progress-Account') || '';
        if (!token || !uuid.test(expectedAccount)) return res.sendStatus(401);
        try {
            const result = await handler(req, [token, expectedAccount]);
            if (!result) return res.status(400).json({error:'Некорректный прогресс'});
            if (!result.rows.length) return res.sendStatus(401);
            return res.json(result.rows[0].items);
        } catch (error) {
            console.error('Test progress error:', /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : 'unknown');
            return res.status(500).json({error:'Не удалось синхронизировать прогресс'});
        }
    };
    router.get('/progress', run((_req, params) => pool.query(`${sessionSql}
      SELECT coalesce((SELECT jsonb_agg(r.payload ORDER BY r.played_ms DESC, r.episode_key) FROM (
        SELECT p.payload, p.played_ms, p.episode_key FROM public.test_player_progress p
        WHERE p.account_id = s.account_id ORDER BY p.played_ms DESC, p.episode_key LIMIT 600
      ) r), '[]'::jsonb) AS items FROM active_session s`, params)));

    router.post('/progress', run((req, params) => {
        if (!Array.isArray(req.body?.items) || !req.body.items.length || req.body.items.length > 6) return null;
        const items = new Map();
        const maxStamp = Date.now() + 300000;
        for (const input of req.body.items) {
            const row = oaSyncProgressRow(input);
            if (!row) return null;
            row.updated = Math.min(row.updated, maxStamp);
            const key = oaSyncProgressKey(row);
            if (items.has(key)) return null;
            items.set(key, {episode_key:key, played_ms:row.updated, payload:row});
        }
        const data = Array.from(items.values()).sort((a,b) => a.episode_key < b.episode_key ? -1 : 1);
        return pool.query(`${sessionSql}, changed AS (
          INSERT INTO public.test_player_progress AS p (account_id, episode_key, played_ms, payload)
          SELECT s.account_id, i.episode_key, i.played_ms, i.payload
          FROM active_session s CROSS JOIN jsonb_to_recordset($3::jsonb) AS i(episode_key text, played_ms bigint, payload jsonb)
          WHERE true ORDER BY i.episode_key
          ON CONFLICT (account_id, episode_key) DO UPDATE SET
            played_ms = greatest(p.played_ms, EXCLUDED.played_ms),
            payload = (CASE WHEN EXCLUDED.played_ms > p.played_ms THEN EXCLUDED.payload ELSE p.payload END)
              || jsonb_build_object('done', (p.payload->>'done')::boolean OR (EXCLUDED.payload->>'done')::boolean)
          RETURNING payload
        ) SELECT coalesce((SELECT jsonb_agg(payload) FROM changed), '[]'::jsonb) AS items FROM active_session`,
        [...params, JSON.stringify(data)]);
    }));
}
