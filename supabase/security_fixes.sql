-- =============================================================================
-- Security fixes from the December 2026 review. Safe to re-run.
-- Run after every other auction and draft file (scripts/db-apply.cjs order).
--
-- 1. Joining an auction room needs its key: a direct insert into room_users is only for the
--    room's own host (creating the room); everyone else joins through join_room().
-- 2. Starting the auction: the host any time, others only once enough players are ready.
-- 3. Members can't rename themselves or fake being away by writing room_users directly.
-- 4. The host's live_auction_state row must start empty (no pre-filled lot or bidder).
-- 5. Hosts adding missing players: a real team of the event, a plain name, at most 5 each.
-- =============================================================================

-- 1.
DROP POLICY IF EXISTS allow_insert_room_users ON public.room_users;
DROP POLICY IF EXISTS room_users_insert_host ON public.room_users;
CREATE POLICY room_users_insert_host ON public.room_users
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_users.room_id AND r.admin_user_id = auth.uid())
  );

-- 2.
CREATE OR REPLACE FUNCTION public.auction_start_first_lot(p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s live_auction_state%ROWTYPE;
  lid uuid;
  b bigint;
  now_ts timestamptz := clock_timestamp();
  n integer;
  members integer;
  ready integer;
  needed integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.room_users ru WHERE ru.room_id = p_room_id AND ru.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'You are not in this room';
  END IF;
  -- the host may start at any time; anyone else only once enough players are ready
  -- (the same rule as lib/auctionConsensus: 3 to 10 players, all 3 or a strict majority ready)
  IF NOT public._auction_is_room_admin(p_room_id) THEN
    SELECT count(*), count(*) FILTER (WHERE ready_to_start) INTO members, ready
    FROM public.room_users WHERE room_id = p_room_id;
    needed := CASE WHEN members = 3 THEN 3 ELSE members / 2 + 1 END;
    IF members < 3 OR members > 10 OR ready < needed THEN
      RAISE EXCEPTION 'Not enough players are ready to start';
    END IF;
  END IF;

  SELECT * INTO s FROM public.live_auction_state WHERE room_id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No live_auction_state for this room';
  END IF;
  IF s.is_active THEN
    RAISE EXCEPTION 'Auction already active';
  END IF;

  SELECT lot_id, lot_base INTO lid, b
  FROM public.auction_pick_next_lot(p_room_id, NULL)
  LIMIT 1;

  IF lid IS NULL THEN
    RAISE EXCEPTION 'No unsold players match the current filters. Widen filters or reset the room.';
  END IF;

  UPDATE public.live_auction_state las
  SET
    is_active = true,
    current_player_id = lid,
    current_bid = b,
    top_bidder_id = null,
    start_time = now_ts,
    last_bid_time = now_ts,
    timer_type = null
  WHERE las.room_id = p_room_id;

  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'Could not start auction state';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.auction_start_first_lot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auction_start_first_lot(uuid) TO authenticated;

-- 3.
CREATE OR REPLACE FUNCTION public._room_users_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.budget := COALESCE((SELECT r.budget FROM public.rooms r WHERE r.id = NEW.room_id), 1000000000);
      NEW.spent := 0;
      NEW.squad_count := 0;
      NEW.is_admin := EXISTS (
        SELECT 1 FROM public.rooms r
        WHERE r.id = NEW.room_id AND r.admin_user_id = auth.uid()
      );
    ELSE
      IF NEW.budget IS DISTINCT FROM OLD.budget
         OR NEW.spent IS DISTINCT FROM OLD.spent
         OR NEW.squad_count IS DISTINCT FROM OLD.squad_count
         OR NEW.is_admin IS DISTINCT FROM OLD.is_admin
         OR NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.room_id IS DISTINCT FROM OLD.room_id
         -- names (no posing as another member) and presence (the heartbeat writes it)
         OR NEW.username IS DISTINCT FROM OLD.username
         OR NEW.display_name IS DISTINCT FROM OLD.display_name
         OR NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at THEN
        RAISE EXCEPTION 'Only ready_to_start can be changed directly';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 4.
DROP POLICY IF EXISTS live_auction_state_insert_admin ON public.live_auction_state;
CREATE POLICY live_auction_state_insert_admin ON public.live_auction_state
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = live_auction_state.room_id AND r.admin_user_id = auth.uid())
    AND NOT COALESCE(is_active, false)
    AND current_player_id IS NULL
    AND top_bidder_id IS NULL
    AND COALESCE(current_bid, 0) = 0
  );

-- 5.
ALTER TABLE public.draft_pool_players ADD COLUMN IF NOT EXISTS added_by uuid;
CREATE OR REPLACE FUNCTION public.draft_host_add_player(p_draft_id uuid, p_team text, p_name text, p_role text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pool text;
  v_team text := btrim(regexp_replace(COALESCE(p_team, ''), '\s+', ' ', 'g'));
  v_name text := btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'));
  v_role text := NULLIF(btrim(COALESCE(p_role, '')), '');
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'Only the host can add a player';
  END IF;
  IF length(v_name) NOT BETWEEN 2 AND 60 OR length(v_team) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'Enter the player''s name and team (2 to 60 characters each)';
  END IF;
  IF v_role IS NOT NULL AND v_role NOT IN ('Batter', 'Wicketkeeper', 'WK-Batter', 'All-rounder', 'Bowler') THEN
    RAISE EXCEPTION 'Unknown role %', v_role;
  END IF;
  IF v_name !~ '^[[:alpha:]][[:alpha:] .''-]*$' THEN
    RAISE EXCEPTION 'A player''s name can only have letters, spaces, dots, hyphens and apostrophes';
  END IF;
  SELECT pool INTO v_pool FROM public.draft_rooms WHERE id = p_draft_id;
  -- the team must be one of the event's teams, and each host adds only a few players per event
  SELECT t.team INTO v_team FROM (SELECT DISTINCT team FROM public.draft_pool_players WHERE pool = v_pool) t WHERE lower(t.team) = lower(v_team);
  IF v_team IS NULL THEN
    RAISE EXCEPTION 'Pick one of this event''s teams';
  END IF;
  IF (SELECT count(*) FROM public.draft_pool_players WHERE pool = v_pool AND added_by = auth.uid()) >= 5 THEN
    RAISE EXCEPTION 'You have already added 5 players to this event. Ask the app admin to add more.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.draft_pool_players WHERE pool = v_pool AND lower(team) = lower(v_team) AND lower(player_name) = lower(v_name)) THEN
    RAISE EXCEPTION '% is already in the pool', v_name;
  END IF;

  INSERT INTO public.draft_pool_players (pool, sort_no, team, player_name, role, notes, added_by)
  SELECT v_pool, COALESCE(MAX(sort_no), 0) + 1, v_team, v_name, v_role, 'Added by a host', auth.uid()
  FROM public.draft_pool_players WHERE pool = v_pool
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_host_add_player(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_host_add_player(uuid, text, text, text) TO authenticated;
