# OnikaAnime API services

## Cloudflare Worker: `onika-public-api`

Public URL: `https://onika-public-api.support-onikaanime.workers.dev`

Deploy from this directory with Wrangler:

```bash
npx wrangler deploy --config wrangler.toml
```

Endpoints:

- `GET /health`
- `GET /api/animes?page=1&limit=12&order=popularity`
- `GET /api/animes/:id`
- `GET /api/animes/:id/screenshots`
- `GET /api/shikimori-metadata?ids=1,2,3`
- `GET /api/aniliberty/search?query=...`
- `GET /api/aniliberty/release/:idOrAlias`
- `GET /api/aniliberty/episode/:uuid`

Only fixed upstream hosts and known API paths are allowed. The Worker is not an open proxy. Fresh JSON is requested on every Worker request. Successful responses are retained in the edge cache for stale fallback; transient network/429/5xx errors may use the last cached response for the exact URL. A valid empty array is a successful response, not an error. 404 responses do not use stale data. Browser responses are `no-store`, so the browser does not mask fresh requests. HLS playlists and video segments are never proxied or cached.

Run tests and live smoke checks through the repository's `Validate source` GitHub Actions workflow.

## Supabase Edge Function: `onika-player-progress`

Source: `supabase/functions/onika-player-progress/index.ts`

The function is deployed with JWT verification enabled. It resolves the user from the verified access token and never accepts a user id from the browser. The service-role key is read only from the Supabase Edge Function environment and is never included in the repository or frontend.

Deploy with the Supabase CLI:

```bash
supabase functions deploy onika-player-progress --project-ref wsaykqhojwfhpqzxptke
```

The function uses existing `onika_player_progress` storage and the service-only RPCs `oa_player_progress_save_server` and `oa_api_rate_limit_consume_server`. No schema migration is required.
