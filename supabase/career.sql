-- =============================================================================
-- Career numbers for the profile page. Safe to re-run. Run after draft_trades.sql and
-- auction_trades.sql.
--
-- my_trades(): every accepted trade you were part of (drafts and auctions), with the points
-- each player has scored since the trade (points now minus points on the last nightly update
-- before it). The profile picks the best one.
-- =============================================================================
CREATE OR REPLACE FUNCTION public._points_since(p_player bigint, p_at timestamptz)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT points FROM public.player_points WHERE player_id = p_player), 0)
       - COALESCE((SELECT d.points FROM public.player_points_daily d WHERE d.player_id = p_player AND d.day <= (p_at AT TIME ZONE 'Asia/Kolkata')::date ORDER BY d.day DESC LIMIT 1), 0);
$$;
REVOKE ALL ON FUNCTION public._points_since(bigint, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_trades()
RETURNS TABLE (kind text, room_id uuid, room_name text, got text, gave text, got_points numeric, gave_points numeric, decided_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH d AS (
    SELECT t.draft_id AS room_id, r.name AS room_name, t.decided_at,
           CASE WHEN fm.user_id = auth.uid() THEN t.get_player ELSE t.give_player END AS got_id,
           CASE WHEN fm.user_id = auth.uid() THEN t.give_player ELSE t.get_player END AS gave_id
    FROM public.draft_trades t
    JOIN public.draft_rooms r ON r.id = t.draft_id
    JOIN public.draft_members fm ON fm.id = t.from_member
    JOIN public.draft_members tm ON tm.id = t.to_member
    WHERE t.status = 'ACCEPTED' AND auth.uid() IN (fm.user_id, tm.user_id)
  ),
  a AS (
    SELECT t.room_id, r.room_name, t.decided_at,
           public._auction_pool_player(CASE WHEN fu.user_id = auth.uid() THEN t.get_lot ELSE t.give_lot END) AS got_id,
           public._auction_pool_player(CASE WHEN fu.user_id = auth.uid() THEN t.give_lot ELSE t.get_lot END) AS gave_id
    FROM public.auction_trades t
    JOIN public.rooms r ON r.id = t.room_id
    JOIN public.room_users fu ON fu.id = t.from_user
    JOIN public.room_users tu ON tu.id = t.to_user
    WHERE t.status = 'ACCEPTED' AND auth.uid() IN (fu.user_id, tu.user_id)
  ),
  x AS (
    SELECT 'draft'::text AS kind, * FROM d
    UNION ALL
    SELECT 'auction'::text, * FROM a
  )
  SELECT x.kind, x.room_id, x.room_name, g.player_name, v.player_name,
         public._points_since(x.got_id, x.decided_at), public._points_since(x.gave_id, x.decided_at), x.decided_at
  FROM x
  LEFT JOIN public.draft_pool_players g ON g.id = x.got_id
  LEFT JOIN public.draft_pool_players v ON v.id = x.gave_id
  ORDER BY x.decided_at DESC;
$$;
REVOKE ALL ON FUNCTION public.my_trades() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_trades() TO authenticated;
