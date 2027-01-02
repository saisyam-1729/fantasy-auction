-- =============================================================================
-- Catch up on missed nights. Safe to re-run. Run after fantasy_points.sql and auction_fantasy.sql.
--
-- If the nightly job did not run on some night (both the 02:00 run and its retry), that day has
-- no snapshot, so "since yesterday" movement and weekly gains skip it. fill_missed_points_days
-- (called by the job before it saves tonight's numbers) copies the last stored day forward into
-- every missing day up to yesterday, at most 14 days back. Points totals are never touched: a
-- missed day simply shows no change, and tonight's update carries everything since.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.fill_missed_points_days(p_pool text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date := public._points_day();
  v_last date;
  v_day date;
  n integer := 0;
BEGIN
  SELECT MAX(ppd.day) INTO v_last
  FROM public.player_points_daily ppd
  JOIN public.draft_pool_players dp ON dp.id = ppd.player_id AND dp.pool = p_pool
  WHERE ppd.day < v_today;
  IF v_last IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_day IN SELECT g::date FROM generate_series(GREATEST(v_last + 1, v_today - 14), v_today - 1, interval '1 day') g LOOP
    INSERT INTO public.player_points_daily (player_id, day, points)
    SELECT ppd.player_id, v_day, ppd.points
    FROM public.player_points_daily ppd
    JOIN public.draft_pool_players dp ON dp.id = ppd.player_id AND dp.pool = p_pool
    WHERE ppd.day = v_last
    ON CONFLICT (player_id, day) DO NOTHING;

    INSERT INTO public.draft_standings_daily (draft_id, member_id, day, points, rank)
    SELECT s.draft_id, s.member_id, v_day, s.points, s.rank
    FROM public.draft_standings_daily s
    JOIN public.draft_rooms d ON d.id = s.draft_id AND d.pool = p_pool
    WHERE s.day = v_last
    ON CONFLICT (draft_id, member_id, day) DO NOTHING;

    INSERT INTO public.auction_standings_daily (room_id, room_user_id, day, points, rank)
    SELECT s.room_id, s.room_user_id, v_day, s.points, s.rank
    FROM public.auction_standings_daily s
    JOIN public.rooms r ON r.id = s.room_id AND r.player_inventory_type = p_pool
    WHERE s.day = v_last
    ON CONFLICT (room_id, room_user_id, day) DO NOTHING;

    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.fill_missed_points_days(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_missed_points_days(text) TO service_role;
