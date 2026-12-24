# Cloudflare-native API migration

Status: discovery complete; no production routing, database, DNS, secrets, or deployments changed.

## Source of truth

- Current API: `server.js` (Node.js >=22, Express 4, `pg`).
- Current edge relay: `edge/worker.js`.
- Current Worker configuration: `edge/wrangler.toml`.
- Current edge deployment workflow: `.github/workflows/deploy-api-edge.yml`.
- Main branch baseline inspected: server.js blob `8ddf73b467ff0ed62c49f7454b506f0c4fc00f15`.

The current Worker is a reverse proxy, not the API implementation. Its `API_ORIGIN` is `https://onika-api.relaxdev.ru`. The edge tests currently assert that requests are forwarded to that host; they do not test application endpoints or database behavior.

## Existing HTTP contract

### Session and authentication
- `POST /api/auth/login`
- `GET /api/auth/sdk/user`
- `POST /api/auth/sdk/refresh`
- `POST /api/auth/sdk/logout-local`
- `POST /api/auth/session/login`
- `POST /api/auth/session/me`
- `POST /api/auth/session/logout`
- `POST /api/auth/session/profile`
- `POST /api/auth/session/my-list`

### Authenticated user data
All routes below `/api/personal` require a verified Supabase access token and enforce the configured web origin:
- `POST /api/personal/profile`
- `POST /api/personal/my-list`
- `POST /api/personal/my-list-entry`
- `POST /api/personal/my-list-status`
- `POST /api/personal/my-list-rating`
- `POST /api/personal/player-progress`
- `POST /api/personal/player-progress-save`
- `POST /api/personal/player-xp-submit`

### Public catalog and media metadata
- `GET /api/anime/:id`
- `GET /api/anime-images?ids=...`
- `GET /api/aniliberty/search?query=...`
- `GET /api/aniliberty/release/:key`
- `GET /api/anime-catalog?ids=...`
- `GET /api/catalog?path=...`
- `GET /api/shikimori-metadata?ids=...`

### Readiness
- `GET /health`
- `GET /health/xp`
- `GET /health/player-progress`
- `GET /health/media`
- `GET /health/db`
- `GET /health/supabase`

## Critical behavior to preserve

1. Session cookie encryption and refresh semantics; cookies are HttpOnly, Secure, SameSite=None, Partitioned.
2. Supabase user identity must come from token verification. Never accept a browser-supplied user ID for private reads/writes.
3. Service-role/secret credentials remain server-side only. The browser must never receive them.
4. Preserve rate limits and database RPC contracts for player progress and XP.
5. Preserve request validation, response shapes, CORS/origin restrictions, no-store behavior for private endpoints, and error status semantics.
6. Preserve Shikimori and AniLiberty upstream allowlists/timeouts and catalog cache behavior.
7. Keep media delivery separate: the API currently returns AniLiberty metadata; it is not an HLS/segment proxy.

## Migration constraints and decisions

- Do not replace Supabase Auth or move/delete PostgreSQL data.
- Do not change SQL functions, tables, RLS, or migrations as part of the first Worker port.
- Do not switch production frontend traffic until contract tests and staging smoke tests pass.
- Do not remove the existing API host until rollback is no longer required.
- A Worker cannot run the existing Express `app.listen()` server unchanged. Port handlers to the Workers `fetch(request, env, ctx)` model.
- For PostgreSQL access, first verify the current database host supports Cloudflare Hyperdrive connectivity and required TLS/network settings. If not, retain the existing database service or evaluate Containers separately; do not assume a provider migration is required.
- Cloudflare account currently has no zones attached. The existing `workers.dev` hostname can be used for staging; custom-domain setup is a separate, explicit step.

## Safe implementation sequence

1. Build a route-contract test suite against the existing API (status, headers, JSON shapes, auth boundaries).
2. Implement a new Worker API under a separate staging hostname/path, initially with health checks and public catalog routes.
3. Add authenticated session and personal-data routes only after matching the existing Supabase semantics and security tests.
4. Verify PostgreSQL connectivity and RPC compatibility before enabling any database-backed Worker route.
5. Run staging tests for anonymous access, two distinct users, expired/invalid tokens, rate limiting, empty catalog results, upstream timeouts, and stale-cache fallback.
6. Switch the frontend API base only after explicit acceptance of the staging results; preserve a one-step rollback to the current API.

## Current state

A dedicated Git branch `cloudflare-native-migration` has been created from `main`. This document is the first migration artifact. No production resources have been changed.
