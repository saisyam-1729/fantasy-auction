-- =============================================================================
-- Trades between teams in AUCTION rooms, once the auction is over. Safe to re-run.
-- Run after auction_fantasy.sql and pause_close_away.sql.
--
-- Same rules as draft trades (draft_trades.sql):
--   * The host switches trades on. They work once the auction is not running (closed by the
--     host, or every lot done) and the room has sales.
--   * A one-for-one swap: "my player X for your player Y". At most 3 proposals waiting per
--     team; a proposal lasts 7 days. Only the other team accepts or rejects; the proposer
--     can cancel.
--   * Accepting swaps the two players at once. Each team keeps what its departing player
--     earned for it (auction_banked), and the incoming player counts only from the swap.
--     Prices paid stay as they were (the purse is settled).
--   * Other proposals involving either player are cancelled. Accepted trades are visible to
--     the room; pending ones to the two teams.
-- =============================================================================
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS trades_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.auction_trades (
  id bigserial PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  from_user uuid NOT NULL REFERENCES public.room_users(id) ON DELETE CASCADE,
  to_user uuid NOT NULL REFERENCES public.room_users(id) ON DELETE CASCADE,
  give_lot uuid NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  get_lot uuid NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CHECK (from_user <> to_user)
);
CREATE INDEX IF NOT EXISTS auction_trades_room_idx ON public.auction_trades (room_id, status);

ALTER TABLE public.auction_trades ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auction_trades_read ON public.auction_trades;
CREATE POLICY auction_trades_read ON public.auction_trades
  FOR SELECT TO authenticated
  USING (
    public._is_room_member(room_id)
    AND (
      status = 'ACCEPTED'
      OR EXISTS (SELECT 1 FROM public.room_users ru WHERE ru.id IN (from_user, to_user) AND ru.user_id = auth.uid())
    )
  );
REVOKE ALL ON public.auction_trades FROM anon, authenticated;
GRANT SELECT ON public.auction_trades TO authenticated;

-- the team (room_users.id) that owns a sold lot now
CREATE OR REPLACE FUNCTION public._auction_lot_owner(p_lot uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT us.room_user_id FROM public.user_squads us WHERE us.player_id = p_lot LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._auction_lot_owner(uuid) FROM PUBLIC, anon, authenticated;

-- is the auction over (not running), so squads are settled?
CREATE OR REPLACE FUNCTION public._auction_is_over(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT NOT COALESCE(s.is_active, false) OR COALESCE(s.pause_reason, '') = 'closed' FROM public.live_auction_state s WHERE s.room_id = p_room_id), true)
     AND EXISTS (SELECT 1 FROM public.room_players rp WHERE rp.room_id = p_room_id AND rp.status = 'SOLD');
$$;
REVOKE ALL ON FUNCTION public._auction_is_over(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.auction_set_trades_enabled(p_room_id uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()
    UNION ALL
    SELECT 1 FROM public.room_users ru WHERE ru.room_id = p_room_id AND ru.user_id = auth.uid() AND ru.is_admin
  ) THEN
    RAISE EXCEPTION 'Only the host can switch trades on or off';
  END IF;
  UPDATE public.rooms SET trades_enabled = COALESCE(p_on, false) WHERE id = p_room_id;
  IF NOT COALESCE(p_on, false) THEN
    UPDATE public.auction_trades SET status = 'CANCELLED', decided_at = now(), note = 'Trades were switched off'
    WHERE room_id = p_room_id AND status = 'PENDING';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.auction_set_trades_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_set_trades_enabled(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.auction_propose_trade(p_room_id uuid, p_give uuid, p_get uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_on boolean;
  v_me uuid;
  v_other uuid;
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT trades_enabled INTO v_on FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  SELECT id INTO v_me FROM public.room_users WHERE room_id = p_room_id AND user_id = auth.uid();
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'You are not in this room';
  END IF;
  IF NOT COALESCE(v_on, false) THEN
    RAISE EXCEPTION 'Trades are not switched on for this room';
  END IF;
  IF NOT public._auction_is_over(p_room_id) THEN
    RAISE EXCEPTION 'Trades open once the auction is over';
  END IF;
  IF public._auction_lot_owner(p_give) IS DISTINCT FROM v_me OR NOT EXISTS (SELECT 1 FROM public.room_players WHERE id = p_give AND room_id = p_room_id) THEN
    RAISE EXCEPTION 'You can only trade away one of your own players';
  END IF;
  v_other := public._auction_lot_owner(p_get);
  IF v_other IS NULL OR NOT EXISTS (SELECT 1 FROM public.room_players WHERE id = p_get AND room_id = p_room_id) THEN
    RAISE EXCEPTION 'That player is not on a team';
  END IF;
  IF v_other = v_me THEN
    RAISE EXCEPTION 'That player is already on your team';
  END IF;
  IF EXISTS (SELECT 1 FROM public.auction_trades WHERE room_id = p_room_id AND status = 'PENDING' AND (give_lot IN (p_give, p_get) OR get_lot IN (p_give, p_get))) THEN
    RAISE EXCEPTION 'One of those players is already in a pending trade';
  END IF;
  IF (SELECT COUNT(*) FROM public.auction_trades WHERE room_id = p_room_id AND from_user = v_me AND status = 'PENDING') >= 3 THEN
    RAISE EXCEPTION 'You can have at most 3 proposals waiting';
  END IF;
  INSERT INTO public.auction_trades (room_id, from_user, to_user, give_lot, get_lot)
  VALUES (p_room_id, v_me, v_other, p_give, p_get)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.auction_propose_trade(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_propose_trade(uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.auction_respond_trade(p_trade_id bigint, p_accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.auction_trades%ROWTYPE;
  v_me uuid;
  v_give_pid bigint;
  v_get_pid bigint;
  v_give_now numeric;
  v_get_now numeric;
  v_give_earned numeric;
  v_get_earned numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO t FROM public.auction_trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such trade';
  END IF;
  SELECT id INTO v_me FROM public.room_users WHERE room_id = t.room_id AND user_id = auth.uid();
  IF v_me IS DISTINCT FROM t.to_user THEN
    RAISE EXCEPTION 'Only the team that was offered the trade can answer it';
  END IF;
  IF t.status <> 'PENDING' THEN
    RAISE EXCEPTION 'This trade is already %', lower(t.status);
  END IF;
  PERFORM 1 FROM public.rooms WHERE id = t.room_id FOR UPDATE;
  IF t.created_at < now() - interval '7 days' THEN
    UPDATE public.auction_trades SET status = 'EXPIRED', decided_at = now(), note = 'No answer within 7 days' WHERE id = t.id;
    RETURN;
  END IF;
  IF NOT COALESCE(p_accept, false) THEN
    UPDATE public.auction_trades SET status = 'REJECTED', decided_at = now() WHERE id = t.id;
    RETURN;
  END IF;
  IF NOT (SELECT trades_enabled FROM public.rooms WHERE id = t.room_id) THEN
    RAISE EXCEPTION 'Trades are not switched on for this room';
  END IF;
  IF public._auction_lot_owner(t.give_lot) IS DISTINCT FROM t.from_user OR public._auction_lot_owner(t.get_lot) IS DISTINCT FROM t.to_user THEN
    UPDATE public.auction_trades SET status = 'CANCELLED', decided_at = now(), note = 'A player is no longer on that team' WHERE id = t.id;
    RETURN;
  END IF;

  -- bank what each departing player earned for its team, and start both afresh from now
  v_give_pid := public._auction_pool_player(t.give_lot);
  v_get_pid := public._auction_pool_player(t.get_lot);
  v_give_now := COALESCE((SELECT points FROM public.player_points WHERE player_id = v_give_pid), 0);
  v_get_now := COALESCE((SELECT points FROM public.player_points WHERE player_id = v_get_pid), 0);
  v_give_earned := CASE WHEN v_give_pid IS NULL THEN 0 ELSE v_give_now - COALESCE((SELECT points FROM public.auction_point_offsets WHERE room_id = t.room_id AND pool_player_id = v_give_pid), 0) END;
  v_get_earned := CASE WHEN v_get_pid IS NULL THEN 0 ELSE v_get_now - COALESCE((SELECT points FROM public.auction_point_offsets WHERE room_id = t.room_id AND pool_player_id = v_get_pid), 0) END;

  INSERT INTO public.auction_banked (room_id, room_user_id, points) VALUES (t.room_id, t.from_user, v_give_earned), (t.room_id, t.to_user, v_get_earned)
  ON CONFLICT (room_id, room_user_id) DO UPDATE SET points = public.auction_banked.points + EXCLUDED.points;
  IF v_give_pid IS NOT NULL THEN
    INSERT INTO public.auction_point_offsets (room_id, pool_player_id, points) VALUES (t.room_id, v_give_pid, v_give_now)
    ON CONFLICT (room_id, pool_player_id) DO UPDATE SET points = EXCLUDED.points;
  END IF;
  IF v_get_pid IS NOT NULL THEN
    INSERT INTO public.auction_point_offsets (room_id, pool_player_id, points) VALUES (t.room_id, v_get_pid, v_get_now)
    ON CONFLICT (room_id, pool_player_id) DO UPDATE SET points = EXCLUDED.points;
  END IF;

  -- the swap
  UPDATE public.user_squads SET room_user_id = t.to_user WHERE player_id = t.give_lot;
  UPDATE public.user_squads SET room_user_id = t.from_user WHERE player_id = t.get_lot;
  UPDATE public.room_players SET sold_to_user_id = t.to_user WHERE id = t.give_lot;
  UPDATE public.room_players SET sold_to_user_id = t.from_user WHERE id = t.get_lot;

  UPDATE public.auction_trades SET status = 'ACCEPTED', decided_at = now() WHERE id = t.id;
  UPDATE public.auction_trades SET status = 'CANCELLED', decided_at = now(), note = 'One of the players was traded'
  WHERE room_id = t.room_id AND status = 'PENDING' AND id <> t.id
    AND (give_lot IN (t.give_lot, t.get_lot) OR get_lot IN (t.give_lot, t.get_lot));
END;
$$;
REVOKE ALL ON FUNCTION public.auction_respond_trade(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_respond_trade(bigint, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.auction_cancel_trade(p_trade_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.auction_trades%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO t FROM public.auction_trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.room_users WHERE id = t.from_user AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the team that proposed the trade can cancel it';
  END IF;
  IF t.status <> 'PENDING' THEN
    RAISE EXCEPTION 'This trade is already %', lower(t.status);
  END IF;
  UPDATE public.auction_trades SET status = 'CANCELLED', decided_at = now() WHERE id = t.id;
END;
$$;
REVOKE ALL ON FUNCTION public.auction_cancel_trade(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_cancel_trade(bigint) TO authenticated;
