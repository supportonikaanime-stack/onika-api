CREATE OR REPLACE FUNCTION public.onika_save_player_progress(p_items jsonb)
RETURNS SETOF public.onika_player_progress
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    owner_id uuid := auth.uid();
    server_time bigint;
    item_count integer;
    unique_count integer;
BEGIN
    IF owner_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required'
            USING errcode = '42501';
    END IF;

    IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'Invalid progress batch'
            USING errcode = '22023';
    END IF;

    item_count := pg_catalog.jsonb_array_length(p_items);
    IF item_count NOT BETWEEN 1 AND 12 THEN
        RAISE EXCEPTION 'Invalid progress batch'
            USING errcode = '22023';
    END IF;

    server_time := (pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::bigint;

    SELECT pg_catalog.count(*),
           pg_catalog.count(DISTINCT (i.anime_id, i.release_key, i.ordinal))
      INTO item_count, unique_count
      FROM pg_catalog.jsonb_to_recordset(p_items) AS i(
          anime_id text,
          release_key text,
          ordinal text,
          played_ms bigint,
          done boolean,
          payload jsonb
      );

    IF item_count <> unique_count OR item_count NOT BETWEEN 1 AND 12 THEN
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
            OR i.anime_id !~ '^(shikimori_)?[1-9][0-9]{0,14}$'
            OR i.release_key IS NULL
            OR i.release_key !~ '^[A-Za-z0-9_.-]{1,180}$'
            OR i.ordinal IS NULL
            OR i.ordinal !~ '^[0-9]{1,6}([.][0-9]{1,6})?$'
            OR i.played_ms IS NULL
            OR i.played_ms < 1
            OR i.played_ms > 9007199254740991
            OR i.played_ms > server_time + 60000
            OR i.done IS NULL
            OR i.payload IS NULL
            OR pg_catalog.jsonb_typeof(i.payload) <> 'object'
            OR pg_catalog.jsonb_typeof(i.payload->'position') IS DISTINCT FROM 'number'
            OR pg_catalog.jsonb_typeof(i.payload->'duration') IS DISTINCT FROM 'number'
            OR (i.payload->>'position')::numeric < 0
            OR (i.payload->>'position')::numeric > 86400
            OR (i.payload->>'duration')::numeric < 0
            OR (i.payload->>'duration')::numeric > 86400
            OR pg_catalog.octet_length(i.payload::text) > 4096
    ) THEN
        RAISE EXCEPTION 'Invalid progress item'
            USING errcode = '22023';
    END IF;

    RETURN QUERY
    WITH upserted AS (
        INSERT INTO public.onika_player_progress AS p (
            user_id, anime_id, release_key, ordinal, played_ms, done, payload
        )
        SELECT
            owner_id,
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
            payload = CASE
                WHEN EXCLUDED.played_ms > p.played_ms THEN EXCLUDED.payload
                ELSE p.payload
            END
        WHERE EXCLUDED.played_ms > p.played_ms
        RETURNING user_id, anime_id, release_key, ordinal
    )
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
      CROSS JOIN (SELECT pg_catalog.count(*) FROM upserted) AS applied
     WHERE p.user_id = owner_id
     ORDER BY p.anime_id, p.release_key, p.ordinal;
END;
$function$;

REVOKE ALL ON FUNCTION public.onika_save_player_progress(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.onika_save_player_progress(jsonb) TO authenticated;
