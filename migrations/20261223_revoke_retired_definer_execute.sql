-- These functions are no longer public API entry points.
-- Trigger execution does not require callers to hold EXECUTE on its trigger function after creation.

REVOKE ALL ON FUNCTION public.oa_xp_submit(uuid, bigint, integer, integer, jsonb, jsonb, integer, boolean, integer)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.oa_set_comment_author()
FROM PUBLIC, anon, authenticated, service_role;
