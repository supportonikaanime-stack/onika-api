# Onika API edge relay

This Cloudflare Worker provides an alternate public entry point for the existing API.
It forwards only `/api/*` and `/health*` paths to the fixed HTTPS origin in
`API_ORIGIN`. The client cannot choose an upstream URL, so this is not an open
URL proxy.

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
