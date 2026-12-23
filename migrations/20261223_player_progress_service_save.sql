-- Store player progress only through the server after it verifies the caller's Supabase JWT.
-- The p_uid argument is derived by the API from /auth/v1/user and is never accepted from the browser.

CREATE OR REPLACE FUNCTION public.oa_player_progress_save_server(
    p_uid uuid,
    p_items jsonb
)
RETURNS SETOF public.onika_player_progress
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    server_time bigint;
BEGIN
    IF auth.role() <> 'service_role' THEN
        RAISE EXCEPTION 'Service role required'
            USING errcode = '42501';
    END IF;

    IF p_uid IS NULL THEN
        RAISE EXCEPTION 'User id is required'
            USING errcode = '22023';
    END IF;

    IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
       OR pg_catalog.jsonb_array_length(p_items) NOT BETWEEN 1 AND 12 THEN
        RAISE EXCEPTION 'Invalid progress batch'
            USING errcode = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_to_recordset(p_items) AS i(
            anime_id text,
            release_key text,
            ordinal text,
            played_ms bigint,
            done boolean,
            payload jsonb
        )
        WHERE i.anime_id IS NULL
           OR i.anime_id !~ '^(?:shikimori_)?[1-9][0-9]{0,14}$'
           OR i.release_key IS NULL
           OR i.release_key !~ '^[A-Za-z0-9_.-]{1,180}$'
           OR i.ordinal IS NULL
           OR i.ordinal !~ '^[0-9]{1,6}(\.[0-9]{1,6})?$'
           OR i.played_ms IS NULL OR i.played_ms <= 0
           OR i.done IS NULL
           OR i.payload IS NULL
           OR pg_catalog.jsonb_typeof(i.payload) <> 'object'
           OR pg_catalog.jsonb_typeof(i.payload->'position') IS DISTINCT FROM 'number'
           OR pg_catalog.jsonb_typeof(i.payload->'duration') IS DISTINCT FROM 'number'
    ) THEN
        RAISE EXCEPTION 'Invalid progress row'
            USING errcode = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_to_recordset(p_items) AS i(
            anime_id text,
            release_key text,
            ordinal text
        )
        GROUP BY i.anime_id, i.release_key, i.ordinal
        HAVING pg_catalog.count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate progress row'
            USING errcode = '22023';
    END IF;

    server_time := (pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::bigint;

    RETURN QUERY
    INSERT INTO public.onika_player_progress AS p (
        user_id, anime_id, release_key, ordinal, played_ms, done, payload
    )
    SELECT
        p_uid,
        i.anime_id,
        i.release_key,
        i.ordinal,
        server_time,
        i.done,
        i.payload
    FROM pg_catalog.jsonb_to_recordset(p_items) AS i(
        anime_id text,
        release_key text,
        ordinal text,
        played_ms bigint,
        done boolean,
        payload jsonb
    )
    ORDER BY i.anime_id, i.release_key, i.ordinal
    ON CONFLICT (user_id, anime_id, release_key, ordinal)
    DO UPDATE SET
        played_ms = EXCLUDED.played_ms,
        done = p.done OR EXCLUDED.done,
        payload = EXCLUDED.payload
    RETURNING p.*;
END;
$function$;

REVOKE ALL ON FUNCTION public.oa_player_progress_save_server(uuid, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oa_player_progress_save_server(uuid, jsonb)
TO service_role;

-- The browser no longer writes this table directly. Read access remains owner-scoped by RLS.
DROP POLICY IF EXISTS onika_progress_insert ON public.onika_player_progress;
DROP POLICY IF EXISTS onika_progress_update ON public.onika_player_progress;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.onika_player_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.onika_player_progress TO authenticated;

-- Disable the older client-callable write path; the server-only function replaces it.
REVOKE ALL ON FUNCTION public.onika_save_player_progress(jsonb)
FROM PUBLIC, anon, authenticated, service_role;
