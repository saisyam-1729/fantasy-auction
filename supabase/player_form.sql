-- =============================================================================
-- Player form, for the player profile sheet. Safe to re-run.
-- Run after fantasy_points.sql, security_hardening.sql and auction_fantasy.sql.
--
--   player_form(pool player id)          season points, matches and the last 11 daily
--                                        snapshots (running totals) for any signed-in user
--   auction_player_form(room player id)  the same for a lot in an auction room, for its members
--
-- Season points are already readable by every signed-in user (player_points); this adds
-- the daily history, which the browser cannot read directly.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.player_form(p_player_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_player_id IS NULL THEN NULL
    ELSE jsonb_build_object(
      'points', COALESCE((SELECT pp.points FROM public.player_points pp WHERE pp.player_id = p_player_id), 0),
      'matches', COALESCE((SELECT pp.matches FROM public.player_points pp WHERE pp.player_id = p_player_id), 0),
      'days', COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('day', d.day, 'total', d.points) ORDER BY d.day)
         FROM (SELECT ppd.day, ppd.points FROM public.player_points_daily ppd WHERE ppd.player_id = p_player_id ORDER BY ppd.day DESC LIMIT 11) d),
        '[]'::jsonb)
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.player_form(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.player_form(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.auction_player_form(p_room_player_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public._is_room_member((SELECT rp.room_id FROM public.room_players rp WHERE rp.id = p_room_player_id))
      THEN public.player_form(public._auction_pool_player(p_room_player_id))
    ELSE NULL
  END;
$$;
REVOKE ALL ON FUNCTION public.auction_player_form(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_player_form(uuid) TO authenticated;
