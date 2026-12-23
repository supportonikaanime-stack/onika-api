-- Correct the comment author trigger function created in the initial security migration.
-- COALESCE and NULLIF are SQL special forms and must not be schema-qualified.

CREATE OR REPLACE FUNCTION public.oa_set_comment_author()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_name text;
  v_avatar text;
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NEW.user_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'Comment author must match the authenticated user'
      USING errcode = '42501';
  END IF;

  SELECT
    COALESCE(NULLIF(pg_catalog.btrim(u.name), ''), 'Пользователь'),
    NULLIF(pg_catalog.btrim(u.avatar_url), '')
  INTO v_name, v_avatar
  FROM public.users AS u
  WHERE u.id = v_actor;

  NEW.user_name := pg_catalog.left(COALESCE(v_name, 'Пользователь'), 120);
  NEW.user_avatar := v_avatar;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.oa_set_comment_author() FROM PUBLIC, anon, authenticated;
