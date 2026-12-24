# Onika API — Cloudflare preview

This directory contains a Cloudflare Workers adaptation of the current `server.js`.
The original root `server.js` remains unchanged and continues to power relaxdev.ru.

## Runtime adaptation

- Express is hosted through Cloudflare's `httpServerHandler`.
- PostgreSQL is expected through a Hyperdrive binding named `HYPERDRIVE`.
- `pg` is pinned to the Hyperdrive-compatible major/minimum line (`^8.16.3`).
- Other existing server environment variables are read through `process.env`; configure them as Worker secrets, not plaintext vars.
- No frontend URL, DNS, current Worker, Supabase schema, RLS, or database data is changed by this source addition.

## Before deploying a database-backed build

1. Confirm the existing PostgreSQL endpoint is publicly reachable from Cloudflare Hyperdrive and supports TLS.
2. Create a separate Hyperdrive configuration pointing to the *same existing database* (no schema changes).
3. Bind its ID as `HYPERDRIVE` in Wrangler.
4. Add the existing server variables as encrypted Worker secrets in the Cloudflare dashboard. Do not commit them or send them in chat.
5. Run the read-only `/health/db`, `/health/supabase`, `/health/player-progress`, `/health/media` checks before functional tests.
6. Keep the current relaxdev API untouched as the fallback.

Without the Hyperdrive binding and secrets, DB/auth-dependent routes intentionally remain not ready. This is safer than silently routing them to a different database.

## Local build validation

```sh
cd cloudflare
npm install
npm run check
npm run build:check
```

The dry run bundles the Worker but does not deploy it.
