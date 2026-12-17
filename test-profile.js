const sessionSql = `SELECT account_id FROM public.test_auth_sessions WHERE token_hash=$1 AND expires_at>now()`;
const readSql = `SELECT s.account_id AS account, coalesce(p.nickname,'') AS nickname,
  coalesce(p.show_continue,true) AS show_continue, a.revision AS avatar_revision
  FROM (${sessionSql}) s LEFT JOIN public.test_oa_profiles p ON p.uid=s.account_id
  LEFT JOIN public.test_oa_avatars a ON a.uid=s.account_id`;
const saveSql = `WITH saved AS (INSERT INTO public.test_oa_profiles(uid,nickname,show_continue)
  SELECT s.account_id,$3,$4 FROM (${sessionSql}) s WHERE s.account_id=$2::uuid
  ON CONFLICT (uid) DO UPDATE SET nickname=EXCLUDED.nickname,show_continue=EXCLUDED.show_continue
  RETURNING uid AS account,nickname,show_continue)
  SELECT saved.*, a.revision AS avatar_revision FROM saved
  LEFT JOIN public.test_oa_avatars a ON a.uid=saved.account`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function installTestProfile(router, pool, session) {
  const handle = save => async (req, res) => {
    const token = session(req);
    if (!token) return res.status(401).json({error:'Войди в тестовый аккаунт снова.'});
    try {
      let result;
      if (save) {
        const expected = req.get('X-Onika-Profile-Account'); // Only a stale-tab guard; ownership comes from the session.
        const b = req.body;
        const nickname = typeof b?.nickname === 'string' ? b.nickname.normalize('NFC').trim() : null;
        if (typeof expected !== 'string' || !uuid.test(expected)) {
          return res.status(400).json({error:'Обнови страницу и попробуй снова.'});
        }
        if (nickname === null || (nickname !== '' && ([...nickname].length > 32 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(nickname)))) {
          return res.status(400).json({error:'Ник: до 32 символов. Начни с буквы или цифры; допустимы пробел, точка, дефис и подчёркивание.'});
        }
        if (typeof b?.show_continue !== 'boolean') return res.status(400).json({error:'Некорректное значение настройки.'});
        result = await pool.query(saveSql, [token, expected, nickname, b.show_continue]);
      } else {
        result = await pool.query(readSql, [token]);
      }
      if (!result.rows[0]) return res.status(401).json({error:'Сессия закончилась или аккаунт сменился. Войди снова.'});
      return res.json(result.rows[0]);
    } catch (err) {
      console.error('Test profile error:', /^[0-9A-Z]{5}$/.test(err.code || '') ? err.code : 'unknown');
      return res.status(503).json({error:'Профиль временно недоступен. Попробуй ещё раз.'});
    }
  };
  router.get('/profile', handle(false));
  router.post('/profile', handle(true));
}
