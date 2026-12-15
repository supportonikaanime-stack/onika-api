const statuses = new Set(['watching', 'planned', 'completed', 'favorite', 'dropped']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const active = `WITH active_session AS (
  SELECT account_id FROM public.test_auth_sessions
  WHERE token_hash = $1 AND account_id = $2::uuid AND expires_at > now()
)`;

function animeId(value) {
  return typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value) &&
    Number.isSafeInteger(Number(value)) ? value : null;
}

export function installTestList(router, pool, session) {
  const run = handler => async (req, res) => {
    const token = session(req);
    const expectedAccount = req.get('X-Onika-List-Account') || '';
    // This header only guards against a changed session in another tab. It cannot select a list.
    if (!token || !uuid.test(expectedAccount)) return res.sendStatus(401);
    try {
      const result = await handler(req, [token, expectedAccount]);
      if (result === null) return res.status(400).json({ error: 'Некорректный статус или ID аниме' });
      if (!result.rows.length) return res.sendStatus(401);
      return res.json(result.rows[0].value);
    } catch (error) {
      console.error('Test list error:', /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : 'unknown');
      return res.status(500).json({ error: 'Не удалось обратиться к тестовому списку' });
    }
  };

  router.get('/list', run((req, params) => {
    const status = req.query.status;
    if (status !== undefined && !statuses.has(status)) return null;
    return pool.query(`${active}
      SELECT COALESCE((SELECT json_agg(json_build_object('anime_id', l.anime_id::text, 'status', l.status)
                                ORDER BY l.updated_at DESC, l.anime_id DESC)
        FROM public.test_user_lists l
        WHERE l.account_id = s.account_id AND ($3::text IS NULL OR l.status = $3)), '[]'::json) AS value
      FROM active_session s`, [...params, status ?? null]);
  }));

  router.get('/list/:id', run((req, params) => {
    const id = animeId(req.params.id);
    if (!id) return null;
    return pool.query(`${active}
      SELECT (SELECT json_build_object('anime_id', l.anime_id::text, 'status', l.status)
        FROM public.test_user_lists l WHERE l.account_id = s.account_id AND l.anime_id = $3) AS value
      FROM active_session s`, [...params, id]);
  }));

  // Existing test-auth middleware requires JSON and X-Onika-Test before any POST.
  router.post('/list/:id', run((req, params) => {
    const id = animeId(req.params.id);
    const status = req.body?.status;
    if (!id || (status !== null && !statuses.has(status))) return null;
    if (status === null) {
      return pool.query(`${active}, changed AS (
        DELETE FROM public.test_user_lists l USING active_session s
        WHERE l.account_id = s.account_id AND l.anime_id = $3
      ) SELECT NULL::json AS value FROM active_session`, [...params, id]);
    }
    return pool.query(`${active}, changed AS (
      INSERT INTO public.test_user_lists (account_id, anime_id, status)
      SELECT account_id, $3, $4 FROM active_session WHERE true
      ON CONFLICT (account_id, anime_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()
      RETURNING anime_id, status
    ) SELECT json_build_object('anime_id', anime_id::text, 'status', status) AS value FROM changed`,
      [...params, id, status]);
  }));
}
