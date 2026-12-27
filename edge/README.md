# Onika API edge relay

This Cloudflare Worker provides an alternate public entry point for the existing API.
It forwards only `/api/*` and `/health*` paths to the fixed HTTPS origin in
`API_ORIGIN`. The client cannot choose an upstream URL, so this is not an open
URL proxy.

## Main-site home API

The existing `onika-api-edge` Worker also serves `GET /api/home` for the main OnikaAnime site. It requests hero candidates, current-season titles, top-rated titles, and upcoming titles from Shikimori. Each exact upstream query is fetched fresh first; a transient network/429/5xx failure may use the last successful cached response for that exact query. Valid empty arrays remain empty. The endpoint does not read or write Supabase and does not cache video streams.

## Deploy

1. Enable a `workers.dev` subdomain in Cloudflare Workers & Pages.
2. Create a Cloudflare API token with the account-level **Workers Scripts: Edit**
   permission.
3. In the GitHub repository settings, add Actions secrets:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
4. Merge the API edge relay change into `main`.
5. Run **Actions → Deploy Onika API edge relay → Run workflow**.

The deployment output prints the public `workers.dev` URL. Configure that URL
in the site's `oa-api-edge` meta tag. The original RelaxDev API remains a
fallback until the edge route has been verified.

For production, prefer a custom domain in a Cloudflare zone controlled by the
project owner. Cloudflare documents `workers.dev` as a quick-start route for
personal or hobby projects rather than the preferred production hostname.
