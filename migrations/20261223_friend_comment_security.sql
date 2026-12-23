-- OnikaAnime security hardening: friend relationships and comment author identity.
-- Existing tables were checked before applying: friends and anime_comments contain no rows.

ALTER TABLE public.friends
  ALTER COLUMN user_id SET NOT NULL,
  ALTER COLUMN friend_id SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN status SET NOT NULL;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.friends'::regclass
      AND conname = 'friends_no_self_relationship'
  ) THEN
    ALTER TABLE public.friends
      ADD CONSTRAINT friends_no_self_relationship CHECK (user_id <> friend_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.friends'::regclass
      AND conname = 'friends_valid_status'
  ) THEN
    ALTER TABLE public.friends
      ADD CONSTRAINT friends_valid_status CHECK (status IN ('pending', 'accepted'));
  END IF;
END
$migration$;

DROP POLICY IF EXISTS "Users can send friend requests" ON public.friends;
DROP POLICY IF EXISTS "Users can update received requests" ON public.friends;

REVOKE INSERT, UPDATE ON TABLE public.friends FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.friends FROM anon;
GRANT SELECT, DELETE ON TABLE public.friends TO authenticated;

CREATE OR REPLACE FUNCTION public.oa_friend_request(p_friend_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_reverse_status text;
  v_outgoing_status text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;
  IF p_friend_id IS NULL OR p_friend_id = v_actor THEN
    RAISE EXCEPTION 'Invalid friend id' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users AS u WHERE u.id = p_friend_id) THEN
    RETURN 'user_not_found';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      LEAST(v_actor::text, p_friend_id::text) || ':' ||
      GREATEST(v_actor::text, p_friend_id::text),
      0
    )
  );

  SELECT f.status
    INTO v_reverse_status
    FROM public.friends AS f
   WHERE f.user_id = p_friend_id
     AND f.friend_id = v_actor
   FOR UPDATE;

  IF FOUND THEN
    IF v_reverse_status = 'accepted' THEN
      INSERT INTO public.friends (user_id, friend_id, status)
      VALUES (v_actor, p_friend_id, 'accepted')
      ON CONFLICT (user_id, friend_id)
      DO UPDATE SET status = 'accepted';
      RETURN 'already_friends';
    END IF;

    IF v_reverse_status = 'pending' THEN
      UPDATE public.friends
         SET status = 'accepted'
       WHERE user_id = p_friend_id
         AND friend_id = v_actor;

      INSERT INTO public.friends (user_id, friend_id, status)
      VALUES (v_actor, p_friend_id, 'accepted')
      ON CONFLICT (user_id, friend_id)
      DO UPDATE SET status = 'accepted';
      RETURN 'accepted';
    END IF;
  END IF;

  SELECT f.status
    INTO v_outgoing_status
    FROM public.friends AS f
   WHERE f.user_id = v_actor
     AND f.friend_id = p_friend_id
   FOR UPDATE;

  IF FOUND THEN
    RETURN CASE
      WHEN v_outgoing_status = 'accepted' THEN 'already_friends'
      ELSE 'request_pending'
    END;
  END IF;

  INSERT INTO public.friends (user_id, friend_id, status)
  VALUES (v_actor, p_friend_id, 'pending');

  RETURN 'request_sent';
END;
$function$;

CREATE OR REPLACE FUNCTION public.oa_friend_accept(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_status text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'Invalid friend id' USING errcode = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      LEAST(v_actor::text, p_user_id::text) || ':' ||
      GREATEST(v_actor::text, p_user_id::text),
      0
    )
  );

  SELECT f.status
    INTO v_status
    FROM public.friends AS f
   WHERE f.user_id = p_user_id
     AND f.friend_id = v_actor
   FOR UPDATE;

  IF NOT FOUND OR v_status NOT IN ('pending', 'accepted') THEN
    RETURN 'request_not_found';
  END IF;

  UPDATE public.friends
     SET status = 'accepted'
   WHERE user_id = p_user_id
     AND friend_id = v_actor;

  INSERT INTO public.friends (user_id, friend_id, status)
  VALUES (v_actor, p_user_id, 'accepted')
  ON CONFLICT (user_id, friend_id)
  DO UPDATE SET status = 'accepted';

  RETURN 'accepted';
END;
$function$;

REVOKE ALL ON FUNCTION public.oa_friend_request(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.oa_friend_accept(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oa_friend_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.oa_friend_accept(uuid) TO authenticated;

-- Comment authors are read-only identity fields, sourced from the signed-in profile.
ALTER TABLE public.anime_comments
  ADD CONSTRAINT anime_comments_text_length_check
  CHECK (pg_catalog.char_length(pg_catalog.btrim(text)) BETWEEN 1 AND 500);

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
    pg_catalog.coalesce(pg_catalog.nullif(pg_catalog.btrim(u.name), ''), 'Пользователь'),
    pg_catalog.nullif(pg_catalog.btrim(u.avatar_url), '')
  INTO v_name, v_avatar
  FROM public.users AS u
  WHERE u.id = v_actor;

  NEW.user_name := pg_catalog.left(pg_catalog.coalesce(v_name, 'Пользователь'), 120);
  NEW.user_avatar := v_avatar;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS oa_comments_author_before_insert ON public.anime_comments;
CREATE TRIGGER oa_comments_author_before_insert
BEFORE INSERT ON public.anime_comments
FOR EACH ROW
EXECUTE FUNCTION public.oa_set_comment_author();

REVOKE ALL ON FUNCTION public.oa_set_comment_author() FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Auth users can create comments" ON public.anime_comments;
CREATE POLICY "Authenticated users can create own comments"
  ON public.anime_comments
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

REVOKE INSERT, UPDATE ON TABLE public.anime_comments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.anime_comments TO anon, authenticated;
GRANT DELETE ON TABLE public.anime_comments TO authenticated;
GRANT INSERT (anime_id, user_id, text) ON TABLE public.anime_comments TO authenticated;
