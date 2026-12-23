-- Legacy client-callable XP submission is superseded by the server-verified API route.
-- Keep execution available only to the trusted server role during any internal transition.
REVOKE ALL
ON FUNCTION public.oa_xp_submit(uuid, bigint, integer, integer, jsonb, jsonb, integer, boolean, integer)
FROM PUBLIC, anon, authenticated;
