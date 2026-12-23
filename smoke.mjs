import assert from 'node:assert/strict';
const root = new URL(process.env.ONIKA_API_URL || 'https://onika-api.relaxdev.ru');
const origin = process.env.ONIKA_WEB_ORIGIN || 'https://supportonikaanime-stack.github.io';
const imageId = process.env.ONIKA_SMOKE_IMAGE_ID;
const get = async (path, options) => {
  const res = await fetch(new URL(path, root), {...options, signal:AbortSignal.timeout(10000)});
  assert.ok(res.ok, `${path}: HTTP ${res.status}`);
  return res.json();
};
const health = await get('/health');
assert.equal(health.build, 'session-relay-1');
for (const path of ['/health/supabase','/health/db']) assert.equal((await get(path)).ok, true);
assert.equal((await get('/health/media')).images, 'populated');
const preflight = await fetch(new URL('/api/personal/player-progress',root), {
  method:'OPTIONS', signal:AbortSignal.timeout(10000), headers:{Origin:origin,
    'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}
});
assert.equal(preflight.status, 204);
assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
if (imageId) {
  assert.match(imageId, /^[1-9]\d{0,14}$/);
  const rows = await get('/api/anime-images?ids=' + imageId);
  const row = rows.find(r => r.shikimori_id === imageId && (r.poster_url || r.banner_url));
  assert.ok(row, 'No artwork mapped to the real ID');
  for (const url of [row.poster_url, row.banner_url].filter(Boolean)) {
    const result = await fetch(url, {signal:AbortSignal.timeout(10000)});
    const type = result.headers.get('content-type') || '';
    await result.body?.cancel();
    assert.ok(result.ok && /^image\//i.test(type), `Image response: HTTP ${result.status}; ${type}`);
  }
} else console.warn('Artwork files not tested: set ONIKA_SMOKE_IMAGE_ID.');
console.log('Public readiness and site-origin checks passed. Private data and playback require the two-device test.');
