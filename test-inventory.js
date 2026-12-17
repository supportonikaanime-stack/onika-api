export function installTestInventory(router, pool, session) {
  router.get('/inventory', async (req, res) => {
    const token = session(req);
    if (!token) return res.status(401).json({ error: 'Войди в тестовый аккаунт снова.' });
    try {
      const { rows: [row] } = await pool.query(`
        SELECT s.account_id AS account, COALESCE((
          SELECT json_agg(json_build_object('name', i.name) ORDER BY i.acquired_at DESC, i.item_key)
          FROM (
            SELECT item_key, name, acquired_at FROM public.test_oa_inventory
            WHERE uid = s.account_id ORDER BY acquired_at DESC, item_key LIMIT 201
          ) i
        ), '[]'::json) AS items
        FROM public.test_auth_sessions s
        WHERE s.token_hash = $1 AND s.expires_at > now()`, [token]);
      if (!row) return res.status(401).json({ error: 'Войди в тестовый аккаунт снова.' });
      return res.json({ account: row.account, items: row.items.slice(0, 200), more: row.items.length > 200 });
    } catch (error) {
      console.error('Test inventory error:', /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : 'unknown');
      return res.status(503).json({ error: 'Инвентарь временно недоступен.' });
    }
  });
}
