-- Fantasy points from ESPN scorecards (lib/espnPoints.ts), for events whose statz points page
-- can no longer be read: statz now puts automated visitors behind a bot check, so the nightly
-- sync has had nothing since 8 December 2026.
--
-- A source with espn_league set is synced as: frozen baseline (statz's last totals, below) plus
-- the points of every finished ESPN match that started at or after espn_from.
-- Safe to re-run. Run after fantasy_points.sql and match_day.sql.

ALTER TABLE public.fantasy_sources ADD COLUMN IF NOT EXISTS espn_league text;
ALTER TABLE public.fantasy_sources ADD COLUMN IF NOT EXISTS espn_from timestamptz;

CREATE TABLE IF NOT EXISTS public.points_baseline (
  player_id bigint PRIMARY KEY REFERENCES public.draft_pool_players(id) ON DELETE CASCADE,
  pool text NOT NULL,
  points numeric NOT NULL,
  matches integer NOT NULL DEFAULT 0
);
ALTER TABLE public.points_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.points_baseline FROM anon, authenticated;

-- ILT20 2026: statz's last update (day 2026-12-08) counted every match up to 6 December.
-- Freeze those totals once; ESPN adds the matches from 7 December on.
INSERT INTO public.points_baseline (player_id, pool, points, matches)
SELECT d.player_id, 'ILT20_2026', d.points, COALESCE(pp.matches, 0)
FROM public.player_points_daily d
JOIN public.draft_pool_players dp ON dp.id = d.player_id AND dp.pool = 'ILT20_2026'
LEFT JOIN public.player_points pp ON pp.player_id = d.player_id
WHERE d.day = DATE '2026-12-08'
ON CONFLICT (player_id) DO NOTHING;

UPDATE public.fantasy_sources
SET espn_league = '20921', espn_from = TIMESTAMPTZ '2026-12-07 00:00:00+00', fixtures_url = NULL
WHERE pool = 'ILT20_2026' AND espn_league IS NULL;

-- fixtures now come from ESPN too (ids "espn-<id>"); drop the statz copies so nothing shows twice
DELETE FROM public.fixtures f
USING public.fantasy_sources s
WHERE s.pool = f.pool AND s.espn_league IS NOT NULL AND f.match_id NOT LIKE 'espn-%';
