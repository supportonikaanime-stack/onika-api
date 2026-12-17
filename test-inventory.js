export function installTestInventory(router, pool, session) {
  router.get('/inventory', async (req, res) => {
    const token = session(req);
    if (!token) return res.status(401).json({ error: 'Войди в тестовый аккаунт снова.' });
    try {
      const { rows: [row] } = await pool.query(`
        SELECT s.account_id AS account, COALESCE((
          SELECT json_agg(json_build_object('name', i.name, 'image_url', b.image_url) ORDER BY i.acquired_at DESC, i.item_key)
          FROM (
            SELECT item_key, name, acquired_at FROM public.test_oa_inventory
            WHERE uid = s.account_id ORDER BY acquired_at DESC, item_key LIMIT 201
          ) i LEFT JOIN public.test_oa_badge_images b ON b.item_key = i.item_key
        ), '[]'::json) AS items, (
          SELECT json_build_object('level', r.reward_level, 'name', r.item_name, 'image_url', preview.image_url)
          FROM public.test_oa_level_items() r
          LEFT JOIN public.test_oa_badge_images preview ON preview.item_key = r.item_key
          WHERE r.reward_level > public.test_oa_xp_level(x.xp)
            AND NOT EXISTS (SELECT 1 FROM public.test_oa_inventory owned
              WHERE owned.uid = s.account_id AND owned.item_key = r.item_key)
          ORDER BY r.reward_level LIMIT 1
        ) AS next_reward
        FROM public.test_auth_sessions s
        LEFT JOIN public.test_oa_xp_state x ON x.uid = s.account_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`, [token]);
      if (!row) return res.status(401).json({ error: 'Войди в тестовый аккаунт снова.' });
      return res.json({ account: row.account, items: row.items.slice(0, 200), more: row.items.length > 200, next_reward: row.next_reward });
    } catch (error) {
      console.error('Test inventory error:', /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : 'unknown');
      return res.status(503).json({ error: 'Инвентарь временно недоступен.' });
    }
  });
}
