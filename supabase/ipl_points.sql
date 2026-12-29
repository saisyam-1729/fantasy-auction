-- =============================================================================
-- IPL: a draft pool and nightly fantasy points, the same way as ILT20. Safe to re-run.
-- Run after the IPL player list (player_inventory_ipl2026_seed.generated.sql) and
-- points_espn.sql.
--
--   draft pool 'IPL'   one row per player in the IPL auction list (player_inventory,
--                      inventory_type 'IPL'), same team codes and names, so an auction
--                      room's sold lots find their points (_auction_pool_player) and the
--                      event can be drafted too. Re-running adds players added to the list.
--   fantasy source     ESPN league 8048 (Indian Premier League), counting matches from
--                      espn_from. Until then the nightly job skips it and the points check
--                      leaves it out (see app/api/cron/sync-points and points_health.sql).
-- =============================================================================

INSERT INTO public.draft_pool_players (pool, sort_no, team, player_name, role, image_url)
SELECT 'IPL',
       (SELECT COALESCE(max(sort_no), 0) FROM public.draft_pool_players WHERE pool = 'IPL')
         + row_number() OVER (ORDER BY pi.team, pi.player_name),
       pi.team,
       pi.player_name,
       CASE pi.player_type WHEN 'BAT' THEN 'Batter' WHEN 'BOWL' THEN 'Bowler' WHEN 'ALL' THEN 'All-rounder' WHEN 'WK' THEN 'WK-Batter' END,
       pi.image_url
FROM public.player_inventory pi
WHERE pi.inventory_type = 'IPL'
  AND COALESCE(pi.team, '') <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.draft_pool_players dp
    WHERE dp.pool = 'IPL' AND lower(dp.team) = lower(pi.team) AND lower(dp.player_name) = lower(pi.player_name)
  );

-- the 2027 season (ESPN's current IPL season); first matches expected in March 2027
INSERT INTO public.fantasy_sources (pool, url, label, espn_league, espn_from)
VALUES ('IPL', 'https://www.espn.in/cricket/series/_/id/8048/indian-premier-league', 'ESPN scorecards', '8048', TIMESTAMPTZ '2027-03-01 00:00:00+00')
ON CONFLICT (pool) DO NOTHING;
-- once the 2027 squads are loaded (scripts/import-ipl-squads.cjs moves this row to IPL_2027),
-- a re-run must not bring the old row back
DELETE FROM public.fantasy_sources WHERE pool = 'IPL' AND EXISTS (SELECT 1 FROM public.fantasy_sources WHERE pool LIKE 'IPL\_2%');
