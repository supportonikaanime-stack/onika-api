import express from 'express';
import { installTestXP } from './test-xp.js';
import { installTestProfile } from './test-profile.js';
import { installTestAvatar } from './test-avatar.js';
import { installTestList } from './test-list.js';
import { installTestProgress } from './test-progress.js';
import { installTestInventory } from './test-inventory.js';
import { randomUUID, randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest();
const cookie = '__Host-onika-test-session';
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'strict', path: '/' };
const ttl = 3600000;
const dummy = randomBytes(16);

export function installTestAuth(app, pool) {
  app.use('/test-auth', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const code = process.env.TEST_AUTH_INVITE || '';
  if (!pool || code.length < 32) {
    app.use('/test-auth', (_req, res) => res.sendStatus(404));
    return;
  }
  const router = express.Router();
  app.use('/test-auth', router);
  let attempts = 0;
  let deadline = 0;
  let active = 0;
  router.use((req, res, next) => {
    if (req.method === 'POST') {
      // Auth routes are mounted before CORS; cross-origin pages cannot send this header.
      if (req.get('X-Onika-Test') !== '1' || !req.is('application/json')) return res.sendStatus(403);
    }
    next();
  });
  router.use('/progress', express.json({ limit: '24kb' }));
  installTestAvatar(router, pool, session, express.json({ limit: '1400kb', inflate: false }));
  router.use(express.json({ limit: '4kb' }));
  const wrap = handler => async (req, res) => {
    try { await handler(req, res); }
    catch (err) {
      console.error('Test auth error:', /^[0-9A-Z]{5}$/.test(err.code || '') ? err.code : 'unknown');
      res.status(500).json({ error: 'Ошибка тестовой авторизации' });
    }
  };
  function session(req) {
    const match = (req.headers.cookie || '').match(/(?:^|;\s*)__Host-onika-test-session=([0-9a-f]{64})(?:;|$)/);
    return match ? hash(match[1]) : null;
  }
  const authenticate = register => wrap(async (req, res) => {
    const { email: rawEmail, password, invite } = req.body || {};
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 256) {
      return res.status(400).json({ error: 'Укажи email и тестовый пароль от 12 символов (до 256 байт)' });
    }
    if (Date.now() >= deadline) { attempts = 0; deadline = Date.now() + 60000; }
    if (attempts >= 20 || active >= 3) return res.status(429).json({ error: 'Повтори через минуту' });
    attempts++;
    if (register && (typeof invite !== 'string' || !timingSafeEqual(hash(invite), hash(code)))) {
      return res.status(403).json({ error: 'Неверный код приглашения' });
    }
    active++;
    try {
      let account;
      if (register) {
        const salt = randomBytes(16);
        const key = await derive(password, salt, 64);
        const result = await pool.query(`INSERT INTO public.test_auth_accounts (id,email,salt,password_hash)
          VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id,email`, [randomUUID(),email,salt,key]);
        account = result.rows[0];
        if (!account) return res.status(409).json({ error: 'Тестовый аккаунт уже существует' });
      } else {
        const result = await pool.query('SELECT id,email,salt,password_hash FROM public.test_auth_accounts WHERE email=$1', [email]);
        account = result.rows[0];
        const key = await derive(password, account?.salt || dummy, 64);
        if (!account || !timingSafeEqual(key, account.password_hash)) return res.status(401).json({ error: 'Неверный email или пароль' });
      }
      const token = randomBytes(32).toString('hex');
      await pool.query('DELETE FROM public.test_auth_sessions WHERE expires_at <= now()');
      const old = session(req);
      if (old) await pool.query('DELETE FROM public.test_auth_sessions WHERE token_hash=$1', [old]);
      await pool.query("INSERT INTO public.test_auth_sessions (token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')", [hash(token),account.id]);
      res.cookie(cookie, token, { ...cookieOptions, maxAge: ttl }).status(register ? 201 : 200).json({ id: account.id, email: account.email });
    } finally { active--; }
  });
  router.post('/register', authenticate(true));
  router.post('/login', authenticate(false));
  router.get('/me', wrap(async (req,res) => {
    const token = session(req);
    if (!token) return res.sendStatus(401);
    const { rows } = await pool.query(`SELECT a.id,a.email FROM public.test_auth_sessions s
      JOIN public.test_auth_accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()`, [token]);
    if (!rows[0]) return res.sendStatus(401);
    res.json(rows[0]);
  }));
  router.post('/logout', wrap(async (req,res) => {
    const token = session(req);
    if (token) await pool.query('DELETE FROM public.test_auth_sessions WHERE token_hash=$1',[token]);
    res.clearCookie(cookie,cookieOptions).sendStatus(204);
  }));
  installTestList(router, pool, session);
  installTestXP(router, pool, session);
  installTestProfile(router, pool, session);
  installTestProgress(router, pool, session);
  installTestInventory(router, pool, session);
  router.get('/', (_req,res) => res.sendFile('auth-test.html',{root:new URL('.',import.meta.url).pathname}));
  router.use((_req,res) => res.sendStatus(404));
}
