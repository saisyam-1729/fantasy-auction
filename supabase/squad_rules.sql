-- =============================================================================
-- Squad rules for drafts. Safe to re-run.
-- Run after draft_waivers.sql.
--
-- A draft may carry rules (set when the room is created, editable in the lobby,
-- locked once the draft starts), stored as JSON in draft_rooms.squad_rules:
--   {"min": {"WK": 1, "BAT": 2, "AR": 1, "BWL": 2},   at least this many of each role
--    "max": {"WK": 2},                                at most this many of a role
--    "max_per_team": 4}                               at most this many from one real team
-- Roles come from draft_pool_players.role: Wicketkeeper / WK-Batter = WK, Batter = BAT,
-- All-rounder = AR, Bowler = BWL. A player with no known role counts toward no role.
--
-- Enforced by _draft_rule_violation, used when picking, auto-picking, waiver swaps and
-- trades. "min" is a feasibility rule: a pick is refused when the team could no longer reach
-- its minimums with the picks it has left (so a team must take its last wicketkeeper before it
-- runs out of picks). Hosts can still replace a pick by hand (a host override).
-- =============================================================================

ALTER TABLE public.draft_rooms ADD COLUMN IF NOT EXISTS squad_rules jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public._role_code(p_role text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(btrim(COALESCE(p_role, '')))
    WHEN 'wicketkeeper' THEN 'WK' WHEN 'wk-batter' THEN 'WK' WHEN 'wk' THEN 'WK'
    WHEN 'batter' THEN 'BAT' WHEN 'all-rounder' THEN 'AR' WHEN 'bowler' THEN 'BWL'
    ELSE NULL END;
$$;

-- Check a rules document: only known keys, whole numbers, and the minimums must fit in a squad.
CREATE OR REPLACE FUNCTION public._validate_squad_rules(p_rules jsonb, p_picks integer)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  r jsonb := COALESCE(p_rules, '{}'::jsonb);
  k text;
  v jsonb;
  sect text;
  total integer := 0;
  clean jsonb := '{}'::jsonb;
  minj jsonb := '{}'::jsonb;
  maxj jsonb := '{}'::jsonb;
  roles text[] := ARRAY['WK', 'BAT', 'AR', 'BWL'];
  mn integer;
  mx integer;
BEGIN
  IF jsonb_typeof(r) <> 'object' THEN
    RAISE EXCEPTION 'Squad rules must be an object';
  END IF;
  FOR k IN SELECT jsonb_object_keys(r) LOOP
    IF k NOT IN ('min', 'max', 'max_per_team') THEN
      RAISE EXCEPTION 'Unknown squad rule %', k;
    END IF;
  END LOOP;

  FOREACH sect IN ARRAY ARRAY['min', 'max'] LOOP
    IF r ? sect THEN
      IF jsonb_typeof(r -> sect) <> 'object' THEN
        RAISE EXCEPTION 'Squad rule % must be an object', sect;
      END IF;
      FOR k, v IN SELECT * FROM jsonb_each(r -> sect) LOOP
        IF NOT (k = ANY(roles)) THEN
          RAISE EXCEPTION 'Unknown role % (use WK, BAT, AR, BWL)', k;
        END IF;
        IF jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric <> floor((v #>> '{}')::numeric) OR (v #>> '{}')::int < 0 OR (v #>> '{}')::int > 30 THEN
          RAISE EXCEPTION 'Squad rule % for % must be a whole number from 0 to 30', sect, k;
        END IF;
        IF (v #>> '{}')::int > 0 THEN
          IF sect = 'min' THEN
            minj := minj || jsonb_build_object(k, v);
          ELSE
            maxj := maxj || jsonb_build_object(k, v);
          END IF;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  FOREACH k IN ARRAY roles LOOP
    mn := COALESCE((minj ->> k)::int, 0);
    mx := (maxj ->> k)::int;
    total := total + mn;
    IF mx IS NOT NULL AND mx < mn THEN
      RAISE EXCEPTION 'The maximum for % cannot be below its minimum', k;
    END IF;
  END LOOP;
  IF total > p_picks THEN
    RAISE EXCEPTION 'The minimums add up to %, more than the % picks each team gets', total, p_picks;
  END IF;

  IF r ? 'max_per_team' THEN
    IF jsonb_typeof(r -> 'max_per_team') <> 'number' OR (r ->> 'max_per_team')::numeric <> floor((r ->> 'max_per_team')::numeric)
       OR (r ->> 'max_per_team')::int < 1 OR (r ->> 'max_per_team')::int > 30 THEN
      RAISE EXCEPTION 'max_per_team must be a whole number from 1 to 30';
    END IF;
    clean := clean || jsonb_build_object('max_per_team', r -> 'max_per_team');
  END IF;
  IF minj <> '{}'::jsonb THEN
    clean := clean || jsonb_build_object('min', minj);
  END IF;
  IF maxj <> '{}'::jsonb THEN
    clean := clean || jsonb_build_object('max', maxj);
  END IF;
  RETURN clean;
END;
$$;

-- NULL when the squad is fine; otherwise why not. The squad is the member's current players,
-- minus p_remove, plus p_add (either may be NULL).
CREATE OR REPLACE FUNCTION public._draft_rule_violation(p_draft_id uuid, p_member_id uuid, p_add bigint, p_remove bigint)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rules jsonb;
  picks_each integer;
  squad bigint[];
  total integer;
  remaining integer;
  deficit integer := 0;
  short text := '';
  role_c text;
  n integer;
  cap integer;
  worst record;
  labels jsonb := '{"WK": "wicketkeeper", "BAT": "batter", "AR": "all-rounder", "BWL": "bowler"}';
BEGIN
  SELECT squad_rules, picks_per_team INTO rules, picks_each FROM public.draft_rooms WHERE id = p_draft_id;
  IF rules IS NULL OR rules = '{}'::jsonb THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(array_agg(pk.player_id), '{}') INTO squad
  FROM public.draft_picks pk
  WHERE pk.draft_id = p_draft_id AND pk.member_id = p_member_id AND pk.player_id IS DISTINCT FROM p_remove;
  IF p_add IS NOT NULL THEN
    squad := squad || p_add;
  END IF;
  total := COALESCE(array_length(squad, 1), 0);
  remaining := GREATEST(picks_each - total, 0);

  -- maximums
  FOREACH role_c IN ARRAY ARRAY['WK', 'BAT', 'AR', 'BWL'] LOOP
    IF rules #> ARRAY['max', role_c] IS NOT NULL THEN
      SELECT COUNT(*)::int INTO n FROM public.draft_pool_players dp WHERE dp.id = ANY(squad) AND public._role_code(dp.role) = role_c;
      IF n > (rules #>> ARRAY['max', role_c])::int THEN
        RETURN format('At most %s %s%s allowed in a squad', rules #>> ARRAY['max', role_c], labels ->> role_c, CASE WHEN (rules #>> ARRAY['max', role_c])::int = 1 THEN '' ELSE 's' END);
      END IF;
    END IF;
  END LOOP;
  IF rules ? 'max_per_team' THEN
    cap := (rules ->> 'max_per_team')::int;
    SELECT dp.team, COUNT(*)::int AS c INTO worst
    FROM public.draft_pool_players dp WHERE dp.id = ANY(squad)
    GROUP BY dp.team ORDER BY COUNT(*) DESC LIMIT 1;
    IF worst.c IS NOT NULL AND worst.c > cap THEN
      RETURN format('At most %s players from one team (%s already has %s)', cap, worst.team, worst.c - 1);
    END IF;
  END IF;

  -- minimums: can the squad still get there with the picks that are left?
  FOREACH role_c IN ARRAY ARRAY['WK', 'BAT', 'AR', 'BWL'] LOOP
    IF rules #> ARRAY['min', role_c] IS NOT NULL THEN
      SELECT COUNT(*)::int INTO n FROM public.draft_pool_players dp WHERE dp.id = ANY(squad) AND public._role_code(dp.role) = role_c;
      IF n < (rules #>> ARRAY['min', role_c])::int THEN
        deficit := deficit + ((rules #>> ARRAY['min', role_c])::int - n);
        short := short || CASE WHEN short = '' THEN '' ELSE ', ' END || ((rules #>> ARRAY['min', role_c])::int - n) || ' ' || (labels ->> role_c);
      END IF;
    END IF;
  END LOOP;
  IF deficit > remaining THEN
    RETURN format('That would leave your squad short of: %s', short);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._draft_rule_violation(uuid, uuid, bigint, bigint) FROM PUBLIC, anon, authenticated;

-- Host: change the rules while the draft is still in the lobby.
CREATE OR REPLACE FUNCTION public.draft_set_rules(p_draft_id uuid, p_rules jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.draft_rooms%ROWTYPE;
  clean jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'Only the host can change the squad rules';
  END IF;
  SELECT * INTO d FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  IF d.status <> 'LOBBY' THEN
    RAISE EXCEPTION 'The rules are locked once the draft has started';
  END IF;
  clean := public._validate_squad_rules(p_rules, d.picks_per_team);
  UPDATE public.draft_rooms SET squad_rules = clean, updated_at = now() WHERE id = p_draft_id;
  RETURN clean;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_set_rules(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_set_rules(uuid, jsonb) TO authenticated;

-- create_draft_room with optional squad rules (replaces the 5-argument version).
DROP FUNCTION IF EXISTS public.create_draft_room(text, integer, integer, text, integer);
CREATE OR REPLACE FUNCTION public.create_draft_room(
  p_name text,
  p_picks_per_team integer DEFAULT 15,
  p_max_members integer DEFAULT 10,
  p_pool text DEFAULT 'SMAT_2026',
  p_pick_seconds integer DEFAULT NULL,
  p_rules jsonb DEFAULT NULL
)
RETURNS TABLE (id uuid, room_code text, room_key text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_code text;
  v_key text;
  v_rules jsonb;
  tries integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_name IS NULL OR p_name !~ '^[A-Za-z0-9]{3,30}$' THEN
    RAISE EXCEPTION 'Room name must be 3 to 30 letters or digits';
  END IF;
  IF p_picks_per_team IS NULL OR p_picks_per_team NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Picks per team must be from 1 to 30';
  END IF;
  IF p_max_members IS NULL OR p_max_members NOT BETWEEN 3 AND 10 THEN
    RAISE EXCEPTION 'A draft needs room for 3 to 10 teams';
  END IF;
  IF p_pick_seconds IS NOT NULL AND p_pick_seconds NOT BETWEEN 15 AND 600 THEN
    RAISE EXCEPTION 'The pick timer must be from 15 to 600 seconds';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.draft_pool_players WHERE pool = p_pool) THEN
    RAISE EXCEPTION 'Unknown player pool %', p_pool;
  END IF;
  v_rules := public._validate_squad_rules(p_rules, p_picks_per_team);

  v_key := lpad((floor(random() * 1000000))::int::text, 6, '0');
  LOOP
    tries := tries + 1;
    v_code := p_name || '_' || (floor(random() * 999) + 1)::int;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.draft_rooms d WHERE d.room_code = v_code);
    IF tries > 20 THEN
      RAISE EXCEPTION 'Could not find a free room code. Try another name.';
    END IF;
  END LOOP;

  INSERT INTO public.draft_rooms (room_code, room_key, name, pool, owner_id, picks_per_team, max_members, pick_seconds, squad_rules)
  VALUES (v_code, v_key, p_name, p_pool, auth.uid(), p_picks_per_team, p_max_members, p_pick_seconds, v_rules)
  RETURNING draft_rooms.id INTO v_id;

  INSERT INTO public.draft_members (draft_id, user_id, username, is_host)
  VALUES (v_id, auth.uid(), public._draft_username(), true);

  RETURN QUERY SELECT v_id, v_code, v_key;
END;
$$;
REVOKE ALL ON FUNCTION public.create_draft_room(text, integer, integer, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_draft_room(text, integer, integer, text, integer, jsonb) TO authenticated;

-- The pick, now refused when it breaks the squad rules.
CREATE OR REPLACE FUNCTION public.draft_make_pick(p_draft_id uuid, p_player_id bigint, p_pick_no integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.draft_rooms%ROWTYPE;
  n_members integer;
  pick_no integer;
  on_clock public.draft_members%ROWTYPE;
  v_err text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO d FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND OR NOT public._is_draft_member(p_draft_id) THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;
  IF d.status = 'LOBBY' THEN
    RAISE EXCEPTION 'The draft has not started';
  END IF;
  IF d.status = 'DONE' THEN
    RAISE EXCEPTION 'The draft is over';
  END IF;

  SELECT COUNT(*) INTO n_members FROM public.draft_members WHERE draft_id = p_draft_id;
  SELECT COUNT(*) INTO pick_no FROM public.draft_picks WHERE draft_id = p_draft_id;
  IF p_pick_no IS DISTINCT FROM pick_no THEN
    RAISE EXCEPTION 'That turn has already been taken. Refreshing.';
  END IF;

  SELECT * INTO on_clock FROM public.draft_members
  WHERE draft_id = p_draft_id AND order_pos = public._draft_slot(pick_no, n_members);
  IF on_clock.user_id <> auth.uid() AND NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'It is not your turn';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.draft_pool_players WHERE id = p_player_id AND pool = d.pool) THEN
    RAISE EXCEPTION 'That player is not in this pool';
  END IF;
  IF EXISTS (SELECT 1 FROM public.draft_picks WHERE draft_id = p_draft_id AND player_id = p_player_id) THEN
    RAISE EXCEPTION 'That player has already been picked';
  END IF;
  v_err := public._draft_rule_violation(p_draft_id, on_clock.id, p_player_id, NULL);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION '%', v_err;
  END IF;

  INSERT INTO public.draft_picks (draft_id, pick_no, member_id, player_id, picked_by)
  VALUES (p_draft_id, pick_no, on_clock.id, p_player_id, auth.uid());

  UPDATE public.draft_rooms
  SET status = CASE WHEN pick_no + 1 >= n_members * d.picks_per_team THEN 'DONE' ELSE 'DRAFTING' END,
      updated_at = now()
  WHERE id = p_draft_id;
  RETURN pick_no;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_make_pick(uuid, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_make_pick(uuid, bigint, integer) TO authenticated;

-- Auto-pick: the first wishlist player, else the best by points, that the squad rules allow.
CREATE OR REPLACE FUNCTION public.draft_auto_pick(p_draft_id uuid, p_pick_no integer)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.draft_rooms%ROWTYPE;
  n_members integer;
  pick_no integer;
  on_clock public.draft_members%ROWTYPE;
  v_player bigint;
  c record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO d FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND OR NOT public._is_draft_member(p_draft_id) THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;
  -- not a timed draft, not running, or someone already picked: nothing to do
  IF d.status <> 'DRAFTING' OR d.pick_seconds IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT COUNT(*) INTO pick_no FROM public.draft_picks WHERE draft_id = p_draft_id;
  IF p_pick_no IS DISTINCT FROM pick_no THEN
    RETURN NULL;
  END IF;
  IF now() < d.turn_started_at + make_interval(secs => d.pick_seconds) THEN
    RAISE EXCEPTION 'This turn has not run out yet';
  END IF;

  SELECT COUNT(*) INTO n_members FROM public.draft_members WHERE draft_id = p_draft_id;
  SELECT * INTO on_clock FROM public.draft_members
  WHERE draft_id = p_draft_id AND order_pos = public._draft_slot(pick_no, n_members);

  -- wishlist first, then best available by points; take the first the rules allow
  FOR c IN
    SELECT player_id FROM (
      SELECT w.player_id, 0 AS grp, w.rank::numeric AS ord
      FROM public.draft_wishlist w
      WHERE w.member_id = on_clock.id
        AND NOT EXISTS (SELECT 1 FROM public.draft_picks p WHERE p.draft_id = p_draft_id AND p.player_id = w.player_id)
      UNION ALL
      SELECT dp.id, 1, -(COALESCE(pp.points, 0) - COALESCE(o.points, 0)) * 100000 + dp.sort_no
      FROM public.draft_pool_players dp
      LEFT JOIN public.player_points pp ON pp.player_id = dp.id
      LEFT JOIN public.draft_point_offsets o ON o.draft_id = p_draft_id AND o.player_id = dp.id
      WHERE dp.pool = d.pool
        AND NOT EXISTS (SELECT 1 FROM public.draft_picks p WHERE p.draft_id = p_draft_id AND p.player_id = dp.id)
    ) cand
    ORDER BY grp, ord
  LOOP
    IF public._draft_rule_violation(p_draft_id, on_clock.id, c.player_id, NULL) IS NULL THEN
      v_player := c.player_id;
      EXIT;
    END IF;
  END LOOP;
  IF v_player IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.draft_picks (draft_id, pick_no, member_id, player_id, picked_by)
  VALUES (p_draft_id, pick_no, on_clock.id, v_player, NULL);
  UPDATE public.draft_rooms
  SET status = CASE WHEN pick_no + 1 >= n_members * d.picks_per_team THEN 'DONE' ELSE 'DRAFTING' END,
      updated_at = now()
  WHERE id = p_draft_id;
  RETURN v_player;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_auto_pick(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_auto_pick(uuid, integer) TO authenticated;

-- Waivers: as before, but a swap that would break the squad rules is not granted.
CREATE OR REPLACE FUNCTION public._draft_process_waivers(p_draft_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t record;
  c record;
  swaps integer := 0;
  v_pick integer;
  pp_add numeric;
  pp_drop numeric;
  off_drop numeric;
  done boolean;
  v_err text;
BEGIN
  -- lowest score first; ties: the team that drafted last
  FOR t IN
    SELECT s.member_id
    FROM public._draft_current_standings(p_draft_id) s
    JOIN public.draft_members m ON m.id = s.member_id
    WHERE EXISTS (SELECT 1 FROM public.draft_waiver_claims w WHERE w.member_id = s.member_id AND w.status = 'PENDING')
    ORDER BY s.points ASC, m.order_pos DESC NULLS LAST
  LOOP
    done := false;
    FOR c IN
      SELECT * FROM public.draft_waiver_claims
      WHERE draft_id = p_draft_id AND member_id = t.member_id AND status = 'PENDING'
      ORDER BY rank
    LOOP
      IF done THEN
        UPDATE public.draft_waiver_claims SET status = 'LOST', note = 'Another claim of yours won', processed_at = now() WHERE id = c.id;
        CONTINUE;
      END IF;
      SELECT pick_no INTO v_pick FROM public.draft_picks
      WHERE draft_id = p_draft_id AND member_id = t.member_id AND player_id = c.drop_player_id;
      IF v_pick IS NULL THEN
        UPDATE public.draft_waiver_claims SET status = 'LOST', note = 'The player to drop is no longer on your team', processed_at = now() WHERE id = c.id;
        CONTINUE;
      END IF;
      IF EXISTS (SELECT 1 FROM public.draft_picks WHERE draft_id = p_draft_id AND player_id = c.add_player_id) THEN
        UPDATE public.draft_waiver_claims SET status = 'LOST', note = 'That player was already taken', processed_at = now() WHERE id = c.id;
        CONTINUE;
      END IF;
      v_err := public._draft_rule_violation(p_draft_id, t.member_id, c.add_player_id, c.drop_player_id);
      IF v_err IS NOT NULL THEN
        UPDATE public.draft_waiver_claims SET status = 'LOST', note = v_err, processed_at = now() WHERE id = c.id;
        CONTINUE;
      END IF;

      SELECT COALESCE((SELECT points FROM public.player_points WHERE player_id = c.add_player_id), 0) INTO pp_add;
      SELECT COALESCE((SELECT points FROM public.player_points WHERE player_id = c.drop_player_id), 0) INTO pp_drop;
      SELECT COALESCE((SELECT points FROM public.draft_point_offsets WHERE draft_id = p_draft_id AND player_id = c.drop_player_id), 0) INTO off_drop;

      -- what the dropped player earned for this team stays in its score
      INSERT INTO public.draft_member_bonus (member_id, draft_id, points, banked)
      VALUES (t.member_id, p_draft_id, 0, pp_drop - off_drop)
      ON CONFLICT (member_id) DO UPDATE SET banked = public.draft_member_bonus.banked + EXCLUDED.banked;
      -- both players now count from this moment for whoever holds them next
      INSERT INTO public.draft_point_offsets (draft_id, player_id, points)
      VALUES (p_draft_id, c.drop_player_id, pp_drop), (p_draft_id, c.add_player_id, pp_add)
      ON CONFLICT (draft_id, player_id) DO UPDATE SET points = EXCLUDED.points;

      UPDATE public.draft_picks SET player_id = c.add_player_id, picked_by = NULL WHERE draft_id = p_draft_id AND pick_no = v_pick;
      UPDATE public.draft_captains SET captain_id = NULL WHERE member_id = t.member_id AND captain_id = c.drop_player_id;
      UPDATE public.draft_captains SET vice_id = NULL WHERE member_id = t.member_id AND vice_id = c.drop_player_id;
      UPDATE public.draft_captains SET pending_captain_id = NULL WHERE member_id = t.member_id AND pending_captain_id = c.drop_player_id;
      UPDATE public.draft_captains SET pending_vice_id = NULL WHERE member_id = t.member_id AND pending_vice_id = c.drop_player_id;

      UPDATE public.draft_waiver_claims SET status = 'WON', processed_at = now() WHERE id = c.id;
      swaps := swaps + 1;
      done := true;
    END LOOP;
  END LOOP;
  IF swaps > 0 THEN
    UPDATE public.draft_rooms SET updated_at = now() WHERE id = p_draft_id;
  END IF;
  RETURN swaps;
END;
$$;
REVOKE ALL ON FUNCTION public._draft_process_waivers(uuid) FROM PUBLIC, anon, authenticated;
