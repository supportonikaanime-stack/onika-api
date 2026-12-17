const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const sessionSql = `SELECT account_id FROM public.test_auth_sessions WHERE token_hash=$1 AND expires_at>now()`;
const stateSql = `SELECT s.account_id AS account, public.test_oa_xp_snapshot(s.account_id) AS state FROM (${sessionSql}) s`;
const submitSql = `WITH s AS (${sessionSql})
SELECT s.account_id AS account, CASE WHEN s.account_id=$2::uuid THEN
  public.test_oa_xp_submit(s.account_id,$3::uuid,$4::bigint,$5::int,$6::int,$7::jsonb,$8::jsonb,$9::int,$10::boolean,$11::int)
END AS result FROM s`;

function validPayload(b) {
  if (!b || typeof b.p_batch !== 'string' || !uuid.test(b.p_batch) || !int(b.p_anime,1,Number.MAX_SAFE_INTEGER)
    || !int(b.p_ep,1,10000) || !int(b.p_duration,100,216000) || !int(b.p_ms,0,120000)
    || typeof b.p_film !== 'boolean' || (b.p_film && b.p_ep !== 1)
    || !(b.p_total === null || (!b.p_film && int(b.p_total,b.p_ep,10000)))) return false;
  const ranges = (list,max) => Array.isArray(list) && list.length <= max && list.every(pair =>
    Array.isArray(pair) && pair.length === 2 && int(pair[0],0,b.p_duration) && int(pair[1],pair[0]+1,b.p_duration));
  return ranges(b.p_spans,64) && ranges(b.p_skips,4)
    && b.p_spans.length + b.p_skips.length > 0
    && b.p_spans.reduce((n,[a,z]) => n+z-a,0) <= 1500;
}

export function installTestXP(router,pool,session) {
  const handle = submit => async (req,res) => {
    const token = session(req);
    if (!token) return res.status(401).json({error:'sign_in_required'});
    try {
      if (!submit) {
        const {rows:[row]} = await pool.query(stateSql,[token]);
        if (!row?.state) return res.status(401).json({error:'sign_in_required'});
        return res.json(row);
      }
      const expected = req.get('X-Onika-XP-Account'); // Race guard only. The DB gets the account from the cookie session.
      const b = req.body;
      if (typeof expected !== 'string' || !uuid.test(expected) || !validPayload(b)) {
        return res.status(400).json({error:'invalid_playback',code:'22023'});
      }
      const {rows:[row]} = await pool.query(submitSql,[token,expected,b.p_batch,b.p_anime,b.p_ep,b.p_duration,
        JSON.stringify(b.p_spans),JSON.stringify(b.p_skips),b.p_ms,b.p_film,b.p_total]);
      if (!row) return res.status(401).json({error:'sign_in_required'});
      if (!row.result) return res.status(409).json({error:'session_changed'});
      return res.json({...row.result,account:row.account});
    } catch (err) {
      if (err.code === '22023') return res.status(400).json({error:'invalid_playback',code:'22023'});
      console.error('Test XP database error:', /^[0-9A-Z]{5}$/.test(err.code || '') ? err.code : 'unknown');
      return res.status(503).json({error:'xp_unavailable'});
    }
  };
  router.get('/xp',handle(false));
  router.post('/xp/playback',handle(true));
}
