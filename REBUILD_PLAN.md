# OnikaAnime API and database rebuild

## Target
Node.js 22+, TypeScript, modular HTTP API, PostgreSQL 17 (Supabase), strict input validation, parameterized SQL, structured errors, request IDs, rate limiting, and server-only privileged credentials.

## Domains
- identity/profile
- anime catalog and provider mapping
- playback progress and history
- library and ratings
- XP, achievements, shop, inventory, equipment
- friends, comments/community
- schedule and notifications

## Data migration rules
- Preserve existing auth.users UUIDs and all dependent rows.
- New schema is additive first; use explicit backfills and validation queries.
- Do not drop or rename production tables in the initial migration.
- Every migration must have a documented rollback or forward-recovery procedure.
- Keep old API contracts until the new frontend has completed staged verification.

## Security gates
- Review all SECURITY DEFINER functions and EXECUTE grants individually.
- Confirm RLS policies per table and ownership predicate for every user-owned row.
- Keep service-role credentials server-only.
- Enable leaked-password protection in Auth settings after checking current project auth configuration.
- Verify indexes against real query patterns; do not remove unused indexes without evidence.

## Test gates
- Unit tests for validation and conflict resolution.
- Integration tests for auth, ownership, progress merge, XP/shop transactions, and social actions.
- Migration pre/post row counts and referential-integrity checks.
- Smoke tests for health, catalog, and authenticated endpoints.
