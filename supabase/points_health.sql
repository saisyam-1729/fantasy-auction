-- =============================================================================
-- Is the nightly points update healthy? Safe to re-run.
-- Run after fantasy_points.sql.
--
-- points_health() is callable without signing in (an uptime monitor or the GitHub
-- watchdog calls it through /api/health/points). It returns only counts and times,
-- never player or team names: per points source, when it last ran successfully, how
-- many hours ago, whether that is stale (from 6:00 am India time, today's update is
-- missing), how many rows the page had, how many names could not be matched, and how
-- many of those scored points (they need a name mapping or a new player).
-- ok is false when any source is stale or has unmatched players with points.
-- A source whose season has not started yet (espn_from in the future) is left out.
-- =============================================================================
ALTER TABLE public.fantasy_sources ADD COLUMN IF NOT EXISTS espn_from timestamptz;

CREATE OR REPLACE FUNCTION public.points_health()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (s.pool)
           s.pool, l.day, l.ran_at, l.source_rows, l.matched, jsonb_array_length(l.unmatched) AS unmatched_count,
           (SELECT count(*) FROM jsonb_array_elements(COALESCE(l.unmatched, '[]'::jsonb)) u
             WHERE COALESCE(NULLIF(u->>'points', '')::numeric, 0) <> 0)::int AS unmatched_scoring
    FROM public.fantasy_sources s
    LEFT JOIN public.points_sync_log l ON l.pool = s.pool
    WHERE s.espn_from IS NULL OR s.espn_from <= now()
    ORDER BY s.pool, l.ran_at DESC NULLS LAST
  ),
  checked AS (
    SELECT pool, ran_at, source_rows, matched, unmatched_count, COALESCE(unmatched_scoring, 0) AS unmatched_scoring,
           CASE WHEN ran_at IS NULL THEN NULL ELSE round((EXTRACT(EPOCH FROM (now() - ran_at)) / 3600)::numeric, 1) END AS hours_ago,
           -- the 2:00 am update (or its 5:00 am retry) should have saved today's day by 6:00 am India time
           (ran_at IS NULL OR day < ((now() AT TIME ZONE 'Asia/Kolkata') - interval '6 hours')::date) AS stale
    FROM latest
  )
  SELECT jsonb_build_object(
    'ok', COALESCE(bool_and(NOT stale AND unmatched_scoring = 0), true),
    'checked_at', now(),
    'pools', COALESCE(jsonb_agg(jsonb_build_object(
      'pool', pool, 'ran_at', ran_at, 'hours_ago', hours_ago, 'stale', stale,
      'source_rows', source_rows, 'matched', matched, 'unmatched_count', unmatched_count,
      'unmatched_scoring', unmatched_scoring
    ) ORDER BY pool), '[]'::jsonb)
  )
  FROM checked;
$$;
REVOKE ALL ON FUNCTION public.points_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.points_health() TO anon, authenticated, service_role;
