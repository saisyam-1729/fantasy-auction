-- =============================================================================
-- Match-day view: fixtures and day-by-day points. Safe to re-run.
-- Run after fantasy_points.sql and auction_fantasy.sql.
--
--   fixtures                  upcoming matches per points source, filled by the nightly job
--   draft_daily_gains         each team's points gained per update day in a draft, plus the
--   auction_daily_gains       caller's own players' gains per day
-- =============================================================================

ALTER TABLE public.fantasy_sources ADD COLUMN IF NOT EXISTS fixtures_url text;
UPDATE public.fantasy_sources SET fixtures_url = 'https://statz.ai/cricket/competitions/ilt20'
WHERE pool = 'ILT20_2026' AND fixtures_url IS NULL;

CREATE TABLE IF NOT EXISTS public.fixtures (
  pool text NOT NULL,
  match_id text NOT NULL,
  team_a text NOT NULL,
  team_b text NOT NULL,
  starts_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pool, match_id)
);
CREATE INDEX IF NOT EXISTS fixtures_starts_idx ON public.fixtures (pool, starts_at);
ALTER TABLE public.fixtures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fixtures_read ON public.fixtures;
CREATE POLICY fixtures_read ON public.fixtures FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.fixtures FROM anon, authenticated;
GRANT SELECT ON public.fixtures TO authenticated;

-- The nightly job stores what it read: [{match_id, team_a, team_b, starts_at}].
CREATE OR REPLACE FUNCTION public.upsert_fixtures(p_pool text, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'p_rows must be an array';
  END IF;
  INSERT INTO public.fixtures (pool, match_id, team_a, team_b, starts_at, updated_at)
  SELECT p_pool, r->>'match_id', r->>'team_a', r->>'team_b', (r->>'starts_at')::timestamptz, now()
  FROM jsonb_array_elements(p_rows) r
  ON CONFLICT (pool, match_id) DO UPDATE
  SET team_a = EXCLUDED.team_a, team_b = EXCLUDED.team_b, starts_at = EXCLUDED.starts_at, updated_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.upsert_fixtures(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_fixtures(text, jsonb) TO service_role;

-- Draft: per update day, every team's cumulative points and the gain since the day before,
-- and the gains of the caller's current players. A player's gain on a day is measured from
-- the larger of the day before and the points he had when the team got him (the offset), so
-- points scored before the team had him never show up.
CREATE OR REPLACE FUNCTION public.draft_daily_gains(p_draft_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid;
  teams jsonb;
  mine jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._is_draft_member(p_draft_id) THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;
  SELECT id INTO v_me FROM public.draft_members WHERE draft_id = p_draft_id AND user_id = auth.uid();

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', day, 'member_id', member_id, 'points', points, 'gain', gain) ORDER BY day DESC, member_id), '[]'::jsonb)
  INTO teams
  FROM (
    SELECT s.day, s.member_id, s.points,
           s.points - COALESCE(LAG(s.points) OVER (PARTITION BY s.member_id ORDER BY s.day), 0) AS gain
    FROM public.draft_standings_daily s
    WHERE s.draft_id = p_draft_id
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', day, 'player_id', player_id, 'name', name, 'team', team, 'gain', gain) ORDER BY day DESC, gain DESC), '[]'::jsonb)
  INTO mine
  FROM (
    SELECT d.day, d.player_id, dp.player_name AS name, dp.team,
           d.points - GREATEST(COALESCE(LAG(d.points) OVER (PARTITION BY d.player_id ORDER BY d.day), 0), COALESCE(o.points, 0)) AS gain
    FROM public.draft_picks pk
    JOIN public.player_points_daily d ON d.player_id = pk.player_id
    JOIN public.draft_pool_players dp ON dp.id = pk.player_id
    LEFT JOIN public.draft_point_offsets o ON o.draft_id = p_draft_id AND o.player_id = pk.player_id
    WHERE pk.draft_id = p_draft_id AND pk.member_id = v_me
  ) x
  WHERE gain > 0;

  RETURN jsonb_build_object('teams', teams, 'my_players', mine);
END;
$$;
REVOKE ALL ON FUNCTION public.draft_daily_gains(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_daily_gains(uuid) TO authenticated;

-- Auction room: the same.
CREATE OR REPLACE FUNCTION public.auction_daily_gains(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid;
  teams jsonb;
  mine jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._is_room_member(p_room_id) THEN
    RAISE EXCEPTION 'You are not in this room';
  END IF;
  SELECT id INTO v_me FROM public.room_users WHERE room_id = p_room_id AND user_id = auth.uid();

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', day, 'member_id', member_id, 'points', points, 'gain', gain) ORDER BY day DESC, member_id), '[]'::jsonb)
  INTO teams
  FROM (
    SELECT s.day, s.room_user_id AS member_id, s.points,
           s.points - COALESCE(LAG(s.points) OVER (PARTITION BY s.room_user_id ORDER BY s.day), 0) AS gain
    FROM public.auction_standings_daily s
    WHERE s.room_id = p_room_id
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', day, 'player_id', player_id, 'name', name, 'team', team, 'gain', gain) ORDER BY day DESC, gain DESC), '[]'::jsonb)
  INTO mine
  FROM (
    SELECT d.day, m.pid AS player_id, dp.player_name AS name, dp.team,
           d.points - GREATEST(COALESCE(LAG(d.points) OVER (PARTITION BY m.pid ORDER BY d.day), 0), COALESCE(o.points, 0)) AS gain
    FROM public.user_squads us
    CROSS JOIN LATERAL (SELECT public._auction_pool_player(us.player_id) AS pid) m
    JOIN public.player_points_daily d ON d.player_id = m.pid
    JOIN public.draft_pool_players dp ON dp.id = m.pid
    LEFT JOIN public.auction_point_offsets o ON o.room_id = p_room_id AND o.pool_player_id = m.pid
    WHERE us.room_user_id = v_me
  ) x
  WHERE gain > 0;

  RETURN jsonb_build_object('teams', teams, 'my_players', mine);
END;
$$;
REVOKE ALL ON FUNCTION public.auction_daily_gains(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_daily_gains(uuid) TO authenticated;
