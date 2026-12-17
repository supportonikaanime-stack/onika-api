import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const maxInput = 1024 * 1024;
const maxPixels = 4096 * 4096;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sessionSql = `SELECT account_id FROM public.test_auth_sessions WHERE token_hash=$1 AND expires_at>now()`;
const putSql = `INSERT INTO public.test_oa_avatars (uid, revision, jpeg)
  SELECT s.account_id, $3, $4 FROM (${sessionSql}) s WHERE s.account_id=$2::uuid
  ON CONFLICT (uid) DO UPDATE SET revision=EXCLUDED.revision, jpeg=EXCLUDED.jpeg
  RETURNING uid AS account, revision AS avatar_revision`;
const removeSql = `WITH s AS (${sessionSql}), removed AS (
  DELETE FROM public.test_oa_avatars a USING s WHERE a.uid=s.account_id AND s.account_id=$2::uuid
) SELECT account_id AS account, NULL::uuid AS avatar_revision FROM s WHERE account_id=$2::uuid`;
const readSql = `SELECT a.jpeg FROM (${sessionSql}) s JOIN public.test_oa_avatars a ON a.uid=s.account_id
  WHERE a.revision=$2::uuid`;

function inputFormat(buf) {
  if (buf.length < 16) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'png';
  if (buf.toString('ascii',0,4) === 'RIFF' && buf.toString('ascii',8,12) === 'WEBP') return 'webp';
  return '';
}

export function installTestAvatar(router, pool, session, parseJson) {
  let active = 0;
  const guarded = handler => async (req, res) => {
    const token = session(req);
    if (!token) return res.status(401).json({ error:'Войди в тестовый аккаунт снова.' });
    try { return await handler(req, res, token); }
    catch (err) {
      console.error('Test avatar error:', /^[0-9A-Z]{5}$/.test(err.code || '') ? err.code : 'unknown');
      return res.status(503).json({ error:'Аватар временно недоступен. Попробуй ещё раз.' });
    }
  };
  router.get('/profile/avatar/image', guarded(async (req, res, token) => {
    const revision = req.query.v;
    if (typeof revision !== 'string' || !uuid.test(revision)) return res.sendStatus(404);
    const { rows:[row] } = await pool.query(readSql,[token,revision]);
    if (!row) return res.sendStatus(404);
    res.set('X-Content-Type-Options','nosniff');
    res.set('Cross-Origin-Resource-Policy','same-origin');
    return res.type('jpeg').send(row.jpeg);
  }));
  const authorize = guarded(async (req, res, token) => {
    const expected = req.get('X-Onika-Profile-Account');
    if (typeof expected !== 'string' || !uuid.test(expected)) return res.status(400).json({ error:'Обнови страницу и попробуй снова.' });
    const { rows:[row] } = await pool.query(sessionSql,[token]);
    if (row?.account_id !== expected) return res.status(401).json({ error:'Сессия закончилась или аккаунт сменился.' });
    return parseJson(req,res,err => {
      if (err) return res.status(err.status === 413 ? 413 : 400).json({ error: err.status === 413 ? 'Размер файла — не больше 1 МБ.' : 'Не удалось прочитать запрос.' });
      return write(req,res);
    });
  });
  const write = guarded(async (req, res, token) => {
    const expected = req.get('X-Onika-Profile-Account');
    const b = req.body;
    if (b?.action === 'remove') {
      const { rows:[row] } = await pool.query(removeSql,[token,expected]);
      if (!row) return res.status(401).json({ error:'Сессия закончилась или аккаунт сменился.' });
      return res.json(row);
    }
    const data = b?.data;
    if (b?.action !== 'upload' || typeof data !== 'string' || !data.length || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return res.status(400).json({ error:'Выбери изображение JPEG, PNG или WebP.' });
    }
    const input = Buffer.from(data,'base64');
    if (input.length > maxInput) return res.status(413).json({ error:'Размер файла — не больше 1 МБ.' });
    const format = inputFormat(input);
    if (!format) return res.status(415).json({ error:'Поддерживаются JPEG, PNG и WebP.' });
    if (active >= 2) return res.status(429).json({ error:'Сервер занят обработкой фото. Попробуй чуть позже.' });
    let jpeg;
    active++;
    try {
      const source = sharp(input, { limitInputPixels:maxPixels, failOn:'warning' });
      const meta = await source.metadata();
      if (meta.format !== format || !meta.width || !meta.height || meta.width > 4096 || meta.height > 4096 || (meta.pages ?? 1) > 1) {
        return res.status(422).json({ error:'Нужна статичная картинка размером до 4096×4096 пикселей.' });
      }
      jpeg = await source.rotate().resize(256,256,{fit:'cover'}).flatten({background:'#1b192a'}).jpeg({quality:82}).toBuffer();
      if (!jpeg.length || jpeg.length > 128 * 1024) throw new Error('Invalid encoded avatar size');
    } catch {
      return res.status(422).json({ error:'Не удалось обработать изображение. Проверь файл и размеры (до 4096×4096).' });
    } finally { active--; }
    const { rows:[row] } = await pool.query(putSql,[token,expected,randomUUID(),jpeg]);
    if (!row) return res.status(401).json({ error:'Сессия закончилась или аккаунт сменился.' });
    return res.json(row);
  });
  // Existing test-auth POST guard runs before this route; only this path gets a larger, uncompressed JSON body.
  router.post('/profile/avatar',authorize);
}
