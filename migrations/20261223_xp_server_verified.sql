BEGIN;

ALTER TABLE public.oa_xp_state
  ADD COLUMN IF NOT EXISTS last_submit_at timestamptz;

CREATE OR REPLACE FUNCTION public.oa_xp_submit_server(
    p_uid uuid,
    p_batch uuid,
    p_anime bigint,
    p_ep integer,
    p_duration integer,
    p_spans jsonb,
    p_skips jsonb,
    p_ms integer,
    p_film boolean,
    p_total integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    u uuid := p_uid;
    d date := (now() AT TIME ZONE 'UTC')::date;
    w public.oa_xp_watch%rowtype;
    st public.oa_xp_state%rowtype;
    r jsonb;
    lo integer;
    hi integer;
    n integer;
    dur integer;
    new_ms bigint;
    gained integer := 0;
    day_ integer := 0;
    season_ integer := 0;
    coverage int4multirange := '{}'::int4multirange;
    skips_ int4multirange := '{}'::int4multirange;
    received integer := 0;
    newly_covered integer := 0;
    elapsed_ms integer := 0;
    credited_ms integer := 0;
    allowed_coverage integer := 0;
    retry_after_ms integer := 0;
    server_now timestamptz;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'service_role_required' USING errcode = '42501';
    END IF;

    IF u IS NULL OR p_batch IS NULL OR coalesce(p_anime, 0) <= 0
       OR coalesce(p_ep, 0) NOT BETWEEN 1 AND 10000
       OR coalesce(p_duration, 0) NOT BETWEEN 100 AND 216000
       OR coalesce(jsonb_typeof(p_spans), '') <> 'array'
       OR coalesce(jsonb_typeof(p_skips), '') <> 'array'
       OR coalesce(p_ms, -1) NOT BETWEEN 0 AND 120000
       OR (coalesce(p_film, false) AND p_ep <> 1)
       OR jsonb_array_length(p_spans) NOT BETWEEN 1 AND 64
       OR jsonb_array_length(p_skips) > 4 THEN
        RAISE EXCEPTION 'invalid_playback' USING errcode = '22023';
    END IF;

    PERFORM public.oa_xp_lock(u);

    IF EXISTS (
        SELECT 1 FROM public.oa_xp_batch
        WHERE uid = u AND batch = p_batch
    ) THEN
        RETURN jsonb_build_object('state', public.oa_xp_snapshot(u));
    END IF;

    SELECT * INTO STRICT st
    FROM public.oa_xp_state
    WHERE uid = u
    FOR UPDATE;

    server_now := clock_timestamp();
    elapsed_ms := CASE
        WHEN st.last_submit_at IS NULL THEN 12000
        ELSE greatest(
            0,
            least(
                120000,
                floor(extract(epoch FROM (server_now - st.last_submit_at)) * 1000)::integer
            )
        )
    END;
    credited_ms := least(greatest(0, p_ms), elapsed_ms, 120000);
    allowed_coverage := floor(credited_ms * 2.0 / 100.0)::integer;

    INSERT INTO public.oa_xp_watch(uid, anime, ep, duration)
    VALUES (u, p_anime, p_ep, p_duration)
    ON CONFLICT (uid, anime, ep) DO NOTHING;

    SELECT * INTO STRICT w
    FROM public.oa_xp_watch
    WHERE uid = u AND anime = p_anime AND ep = p_ep;

    dur := w.duration;
    IF abs(dur - p_duration) > greatest(20, dur / 5) THEN
        RAISE EXCEPTION 'duration_mismatch' USING errcode = '22023';
    END IF;

    FOR r IN SELECT value FROM jsonb_array_elements(p_spans)
    LOOP
        IF jsonb_typeof(r) IS DISTINCT FROM 'array'
           OR jsonb_array_length(r) <> 2
           OR (r ->> 0) !~ '^[0-9]{1,6}$'
           OR (r ->> 1) !~ '^[0-9]{1,6}$' THEN
            RAISE EXCEPTION 'invalid_playback' USING errcode = '22023';
        END IF;

        lo := greatest(0, least(dur, (r ->> 0)::integer));
        hi := greatest(0, least(dur, (r ->> 1)::integer));
        IF hi > lo THEN
            coverage := coverage + int4multirange(int4range(lo, hi));
            received := received + hi - lo;
        END IF;
    END LOOP;

    IF received > 1500 THEN
        RAISE EXCEPTION 'invalid_playback' USING errcode = '22023';
    END IF;

    SELECT coalesce(sum(upper(x.r) - lower(x.r)), 0)
    INTO newly_covered
    FROM unnest(coverage - w.spans) AS x(r);

    IF newly_covered > allowed_coverage THEN
        retry_after_ms := greatest(
            1000,
            ceil(newly_covered * 100.0 / 2.0 - credited_ms)::integer
        );
        RETURN jsonb_build_object(
            'rate_limited', true,
            'retry_after_ms', least(30000, retry_after_ms),
            'state', public.oa_xp_snapshot(u)
        );
    END IF;

    FOR r IN SELECT value FROM jsonb_array_elements(p_skips)
    LOOP
        IF jsonb_typeof(r) IS DISTINCT FROM 'array'
           OR jsonb_array_length(r) <> 2
           OR (r ->> 0) !~ '^[0-9]{1,6}$'
           OR (r ->> 1) !~ '^[0-9]{1,6}$' THEN
            RAISE EXCEPTION 'invalid_playback' USING errcode = '22023';
        END IF;

        lo := greatest(0, least(dur, (r ->> 0)::integer));
        hi := greatest(0, least(dur, (r ->> 1)::integer));
        IF hi > lo AND hi - lo <= 1800 THEN
            skips_ := skips_ + int4multirange(int4range(lo, hi));
        END IF;
    END LOOP;

    skips_ := skips_ + w.skips;
    SELECT coalesce(sum(upper(x.r) - lower(x.r)), 0)
    INTO n
    FROM unnest(skips_) AS x(r);
    IF n <= dur / 5 THEN
        w.skips := skips_;
    END IF;

    w.spans := w.spans + coverage;
    SELECT coalesce(sum(upper(x.r) - lower(x.r)), 0)
    INTO n
    FROM unnest(w.spans + w.skips) AS x(r);

    IF NOT w.done AND n * 5 >= dur * 4 THEN
        w.done := true;
        gained := CASE WHEN coalesce(p_film, false) THEN 15 ELSE 10 END;
        IF st.last_day IS DISTINCT FROM d THEN
            day_ := 5;
            st.streak := CASE WHEN st.last_day = d - 1 THEN st.streak + 1 ELSE 1 END;
            st.last_day := d;
        END IF;
    END IF;

    UPDATE public.oa_xp_watch
    SET spans = w.spans, skips = w.skips, done = w.done
    WHERE uid = u AND anime = p_anime AND ep = p_ep;

    IF NOT coalesce(p_film, false)
       AND p_total BETWEEN 1 AND 10000
       AND p_ep <= p_total
       AND w.done
       AND (
           SELECT count(*)
           FROM public.oa_xp_watch
           WHERE uid = u AND anime = p_anime
             AND ep BETWEEN 1 AND p_total AND done
       ) = p_total THEN
        INSERT INTO public.oa_xp_season(uid, anime)
        VALUES (u, p_anime)
        ON CONFLICT (uid, anime) DO NOTHING;
        IF FOUND THEN
            season_ := 20;
        END IF;
    END IF;

    new_ms := st.ms + CASE WHEN received = 0 THEN 0 ELSE credited_ms END;

    INSERT INTO public.oa_xp_batch(uid, batch)
    VALUES (u, p_batch)
    ON CONFLICT (uid, batch) DO NOTHING;

    UPDATE public.oa_xp_state
    SET ms = new_ms,
        last_day = st.last_day,
        streak = st.streak,
        last_submit_at = CASE WHEN received > 0 THEN server_now ELSE last_submit_at END
    WHERE uid = u;

    UPDATE public.users
    SET episodes_watched = coalesce(episodes_watched, 0) + CASE WHEN gained > 0 THEN 1 ELSE 0 END,
        minutes_watched = coalesce(minutes_watched, 0) + new_ms / 60000 - st.ms / 60000,
        days_streak = CASE WHEN st.last_day >= d - 1 THEN st.streak ELSE 0 END
    WHERE id = u;

    RETURN public.oa_xp_awards(u, gained + day_ + season_, 0)
        || jsonb_build_object(
            'episode_xp', gained,
            'day_xp', day_,
            'season_xp', season_
        );
END;
$function$;

REVOKE ALL ON FUNCTION public.oa_xp_submit_server(uuid, uuid, bigint, integer, integer, jsonb, jsonb, integer, boolean, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oa_xp_submit_server(uuid, uuid, bigint, integer, integer, jsonb, jsonb, integer, boolean, integer)
  TO service_role;

COMMIT;
