CREATE TABLE IF NOT EXISTS public.oa_api_rate_limits (
    bucket_key text PRIMARY KEY,
    window_started_at timestamptz NOT NULL,
    request_count integer NOT NULL CHECK (request_count > 0),
    expires_at timestamptz NOT NULL
);
ALTER TABLE public.oa_api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.oa_api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.oa_api_rate_limits TO service_role;
CREATE INDEX IF NOT EXISTS idx_oa_api_rate_limits_expires_at
    ON public.oa_api_rate_limits (expires_at);

CREATE OR REPLACE FUNCTION public.oa_api_rate_limit_consume_server(
    p_key text,
    p_limit integer,
    p_window_ms integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer;
    v_expires_at timestamptz;
    v_allowed boolean;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Service role required'
            USING errcode = '42501';
    END IF;

    IF p_key IS NULL
       OR p_key !~ '^[0-9a-fA-F-]{36}:/player-(progress|progress-save|xp-submit)$'
       OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000
       OR p_window_ms IS NULL OR p_window_ms NOT BETWEEN 1000 AND 3600000 THEN
        RAISE EXCEPTION 'Invalid rate limit parameters'
            USING errcode = '22023';
    END IF;

    INSERT INTO public.oa_api_rate_limits AS current_bucket (
        bucket_key, window_started_at, request_count, expires_at
    )
    VALUES (
        p_key, v_now, 1,
        v_now + (p_window_ms * interval '1 millisecond')
    )
    ON CONFLICT (bucket_key) DO UPDATE
    SET
        window_started_at = CASE
            WHEN current_bucket.expires_at <= v_now THEN v_now
            ELSE current_bucket.window_started_at
        END,
        request_count = CASE
            WHEN current_bucket.expires_at <= v_now THEN 1
            ELSE current_bucket.request_count + 1
        END,
        expires_at = CASE
            WHEN current_bucket.expires_at <= v_now
                THEN v_now + (p_window_ms * interval '1 millisecond')
            ELSE current_bucket.expires_at
        END
    RETURNING request_count, expires_at
    INTO v_count, v_expires_at;

    v_allowed := v_count <= p_limit;

    IF pg_catalog.random() < 0.01 THEN
        DELETE FROM public.oa_api_rate_limits
        WHERE expires_at < v_now - interval '1 day';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'allowed', v_allowed,
        'retry_after_ms',
        CASE WHEN v_allowed THEN 0
             ELSE pg_catalog.greatest(
                 1000,
                 pg_catalog.ceil(
                     pg_catalog.extract(epoch FROM (v_expires_at - v_now)) * 1000
                 )::bigint
             )
        END
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.oa_api_rate_limit_consume_server(text, integer, integer)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oa_api_rate_limit_consume_server(text, integer, integer)
    TO service_role;
