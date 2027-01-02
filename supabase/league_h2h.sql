-- =============================================================================
-- Head-to-head weeks in leagues: each member's fantasy points gained per week (Monday to
-- Sunday, by update day) across the league's rooms. Safe to re-run. Run after leagues.sql,
-- auction_fantasy.sql and fantasy_points.sql.
--
-- The pairings and the win-loss table are worked out in the app (lib/h2h.ts) from this,
-- so the schedule rule lives in one place.
-- =============================================================================
-- The owner may pick the Monday the playoffs start (lib/h2h.ts h2hPlayoffs): regular weeks stop there.
ALTER TABLE public.leagues ADD COLUMN IF NOT EXISTS playoffs_start date;

CREATE OR REPLACE FUNCTION public.set_league_playoffs(p_league_id uuid, p_start date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_this_monday date := date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.leagues WHERE id = p_league_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the league owner can set the playoffs';
  END IF;
  IF p_start IS NOT NULL AND extract(isodow FROM p_start) <> 1 THEN
    RAISE EXCEPTION 'Playoffs start on a Monday';
  END IF;
  IF p_start IS NOT NULL AND p_start < v_this_monday
     AND p_start IS DISTINCT FROM (SELECT playoffs_start FROM public.leagues WHERE id = p_league_id) THEN
    RAISE EXCEPTION 'Pick this week or a later one';
  END IF;
  UPDATE public.leagues SET playoffs_start = p_start WHERE id = p_league_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_league_playoffs(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_league_playoffs(uuid, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.league_weekly_points(p_league_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._is_league_member(p_league_id) THEN
    RAISE EXCEPTION 'You are not in this league';
  END IF;

  RETURN jsonb_build_object(
    'created_at', (SELECT created_at FROM public.leagues WHERE id = p_league_id),
    'playoffs_start', (SELECT playoffs_start FROM public.leagues WHERE id = p_league_id),
    'latest_day', (
      SELECT max(day) FROM (
        SELECT s.day FROM public.league_rooms lr JOIN public.draft_standings_daily s ON lr.kind = 'draft' AND s.draft_id = lr.room_id WHERE lr.league_id = p_league_id
        UNION ALL
        SELECT s.day FROM public.league_rooms lr JOIN public.auction_standings_daily s ON lr.kind = 'auction' AND s.room_id = lr.room_id WHERE lr.league_id = p_league_id
      ) d
    ),
    'members', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'username', m.username, 'joined_at', m.joined_at) ORDER BY m.joined_at, m.user_id)
      FROM public.league_members m WHERE m.league_id = p_league_id
    ), '[]'::jsonb),
    'weeks', COALESCE((
      WITH gains AS (
        -- a team's gain on a day: its standings points minus the day before (0 before its first day)
        SELECT dm.user_id, s.day, s.points - COALESCE(LAG(s.points) OVER (PARTITION BY s.draft_id, s.member_id ORDER BY s.day), 0) AS gain
        FROM public.league_rooms lr
        JOIN public.draft_standings_daily s ON lr.kind = 'draft' AND s.draft_id = lr.room_id
        JOIN public.draft_members dm ON dm.id = s.member_id
        WHERE lr.league_id = p_league_id
        UNION ALL
        SELECT ru.user_id, s.day, s.points - COALESCE(LAG(s.points) OVER (PARTITION BY s.room_id, s.room_user_id ORDER BY s.day), 0)
        FROM public.league_rooms lr
        JOIN public.auction_standings_daily s ON lr.kind = 'auction' AND s.room_id = lr.room_id
        JOIN public.room_users ru ON ru.id = s.room_user_id
        WHERE lr.league_id = p_league_id
      )
      SELECT jsonb_agg(jsonb_build_object('week', w.week, 'user_id', w.user_id, 'points', w.points) ORDER BY w.week, w.user_id)
      FROM (
        SELECT date_trunc('week', g.day)::date AS week, g.user_id, sum(g.gain) AS points
        FROM gains g
        JOIN public.league_members lm ON lm.league_id = p_league_id AND lm.user_id = g.user_id
        GROUP BY 1, 2
      ) w
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.league_weekly_points(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_weekly_points(uuid) TO authenticated;
