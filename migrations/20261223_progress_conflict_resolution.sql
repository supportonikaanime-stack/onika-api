CREATE OR REPLACE FUNCTION public.oa_player_progress_save_server(p_uid uuid, p_items jsonb)
RETURNS SETOF public.onika_player_progress
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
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

    server_time := (pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::bigint;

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
           OR i.played_ms IS NULL
           OR i.played_ms <= 0
           OR i.played_ms > server_time + 120000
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

    INSERT INTO public.onika_player_progress AS p (
        user_id, anime_id, release_key, ordinal, played_ms, done, payload
    )
    SELECT
        p_uid,
        i.anime_id,
        i.release_key,
        i.ordinal,
        i.played_ms,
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
    WHERE EXCLUDED.played_ms > p.played_ms;

    -- Return the canonical row for every key, including rows rejected as stale.
    RETURN QUERY
    SELECT p.*
    FROM public.onika_player_progress AS p
    JOIN pg_catalog.jsonb_to_recordset(p_items) AS i(
        anime_id text,
        release_key text,
        ordinal text
    )
      ON p.anime_id = i.anime_id
     AND p.release_key = i.release_key
     AND p.ordinal = i.ordinal
    WHERE p.user_id = p_uid
    ORDER BY p.anime_id, p.release_key, p.ordinal;
END;
$function$;
