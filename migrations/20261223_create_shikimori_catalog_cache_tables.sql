-- Server-side Shikimori metadata and catalog response caches.
-- These tables are accessed by the Node API through its PostgreSQL connection.
CREATE TABLE IF NOT EXISTS public.anime_catalog (
  shikimori_id bigint PRIMARY KEY,
  title_en text,
  title_ru text,
  description text,
  rating numeric(4, 2),
  episodes integer,
  release_year integer,
  status text,
  genres text[] NOT NULL DEFAULT ARRAY[]::text[],
  screenshots text[] NOT NULL DEFAULT ARRAY[]::text[],
  poster_path text,
  banner_path text,
  source text NOT NULL DEFAULT 'shikimori',
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.shikimori_catalog_cache (
  cache_key text PRIMARY KEY,
  payload jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.anime_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shikimori_catalog_cache ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.anime_catalog FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.shikimori_catalog_cache FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.anime_catalog TO postgres, service_role;
GRANT ALL ON TABLE public.shikimori_catalog_cache TO postgres, service_role;

COMMENT ON TABLE public.anime_catalog IS 'Server-side Shikimori anime metadata cache; accessed by the Onika API database role.';
COMMENT ON TABLE public.shikimori_catalog_cache IS 'Server-side Shikimori catalog response cache; accessed by the Onika API database role.';
