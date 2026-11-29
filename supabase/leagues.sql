-- =============================================================================
-- Season leagues: a running total for a friend group across drafts and auctions
-- (ILT20, SMAT, IPL ...). Safe to re-run. Run after draft_banter.sql.
--
--   leagues         a named group with a join code and key (like a room)
--   league_members  the people in it
--   league_rooms    the drafts and auctions that count towards it
--
-- Scoring (F1 style): in each room that counts, the league members are ranked by fantasy
-- points and earn 25, 18, 15, 12, 10, 8, 6, 4, 2, 1 league points for 1st to 10th (ties share).
-- A room counts once at least two league members played in it. The owner can freeze a room
-- (its result is stored, so later point changes no longer move the league) or take it out.
-- The league leader is the all-time champion.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.leagues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_code text NOT NULL UNIQUE,
  league_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.league_members (
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (league_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.league_rooms (
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('draft', 'auction')),
  room_id uuid NOT NULL,
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  -- when frozen: [{user_id, points}] as they were at that moment
  frozen jsonb,
  PRIMARY KEY (league_id, kind, room_id)
);

ALTER TABLE public.leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_rooms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leagues, public.league_members, public.league_rooms FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public._is_league_member(p_league_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.league_members WHERE league_id = p_league_id AND user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public._is_league_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._is_league_member(uuid) TO authenticated;

DROP POLICY IF EXISTS leagues_read ON public.leagues;
CREATE POLICY leagues_read ON public.leagues FOR SELECT TO authenticated USING (public._is_league_member(id));
DROP POLICY IF EXISTS league_members_read ON public.league_members;
CREATE POLICY league_members_read ON public.league_members FOR SELECT TO authenticated USING (public._is_league_member(league_id));
DROP POLICY IF EXISTS league_rooms_read ON public.league_rooms;
CREATE POLICY league_rooms_read ON public.league_rooms FOR SELECT TO authenticated USING (public._is_league_member(league_id));
GRANT SELECT ON public.leagues, public.league_members, public.league_rooms TO authenticated;

-- ---- create, join, leave, delete -------------------------------------------

CREATE OR REPLACE FUNCTION public.create_league(p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := trim(COALESCE(p_name, ''));
  v_code text;
  v_key text;
  v_id uuid;
  tries integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF char_length(v_name) < 1 OR char_length(v_name) > 40 THEN
    RAISE EXCEPTION 'Give the league a name (up to 40 characters)';
  END IF;
  IF (SELECT COUNT(*) FROM public.leagues WHERE owner_id = auth.uid()) >= 10 THEN
    RAISE EXCEPTION 'You already run 10 leagues';
  END IF;
  LOOP
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.leagues WHERE league_code = v_code);
    tries := tries + 1;
    IF tries > 20 THEN
      RAISE EXCEPTION 'Could not make a league code, try again';
    END IF;
  END LOOP;
  v_key := lpad((floor(random() * 1000000))::int::text, 6, '0');
  INSERT INTO public.leagues (name, owner_id, league_code, league_key) VALUES (v_name, auth.uid(), v_code, v_key) RETURNING id INTO v_id;
  INSERT INTO public.league_members (league_id, user_id, username) VALUES (v_id, auth.uid(), public._draft_username());
  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'key', v_key);
END;
$$;
REVOKE ALL ON FUNCTION public.create_league(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_league(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_league(p_code text, p_key text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  l public.leagues%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO l FROM public.leagues WHERE league_code = upper(trim(COALESCE(p_code, ''))) AND league_key = trim(COALESCE(p_key, ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid league code or key';
  END IF;
  IF EXISTS (SELECT 1 FROM public.league_members WHERE league_id = l.id AND user_id = auth.uid()) THEN
    RETURN l.id;
  END IF;
  IF (SELECT COUNT(*) FROM public.league_members WHERE league_id = l.id) >= 30 THEN
    RAISE EXCEPTION 'This league is full (30 members)';
  END IF;
  INSERT INTO public.league_members (league_id, user_id, username) VALUES (l.id, auth.uid(), public._draft_username());
  RETURN l.id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_league(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_league(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_league(p_league_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM public.leagues WHERE id = p_league_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'The owner cannot leave; delete the league instead';
  END IF;
  DELETE FROM public.league_members WHERE league_id = p_league_id AND user_id = auth.uid();
END;
$$;
REVOKE ALL ON FUNCTION public.leave_league(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_league(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_league(p_league_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  DELETE FROM public.leagues WHERE id = p_league_id AND owner_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the owner can delete a league';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_league(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_league(uuid) TO authenticated;

-- ---- which rooms count -------------------------------------------------------

CREATE OR REPLACE FUNCTION public.league_attach_room(p_league_id uuid, p_kind text, p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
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
  IF p_kind = 'draft' THEN
    IF NOT EXISTS (SELECT 1 FROM public.draft_members WHERE draft_id = p_room_id AND user_id = auth.uid()) THEN
      RAISE EXCEPTION 'You can only add a draft you are in';
    END IF;
    IF (SELECT status FROM public.draft_rooms WHERE id = p_room_id) = 'LOBBY' THEN
      RAISE EXCEPTION 'That draft has not started yet';
    END IF;
  ELSIF p_kind = 'auction' THEN
    IF NOT EXISTS (SELECT 1 FROM public.room_users WHERE room_id = p_room_id AND user_id = auth.uid()) THEN
      RAISE EXCEPTION 'You can only add an auction you are in';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown kind of room';
  END IF;
  IF (SELECT COUNT(*) FROM public.league_rooms WHERE league_id = p_league_id) >= 30 THEN
    RAISE EXCEPTION 'A league can have at most 30 rooms';
  END IF;
  INSERT INTO public.league_rooms (league_id, kind, room_id, added_by) VALUES (p_league_id, p_kind, p_room_id, auth.uid())
  ON CONFLICT DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.league_attach_room(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_attach_room(uuid, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.league_detach_room(p_league_id uuid, p_kind text, p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.leagues WHERE id = p_league_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the league owner can take a room out';
  END IF;
  DELETE FROM public.league_rooms WHERE league_id = p_league_id AND kind = p_kind AND room_id = p_room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.league_detach_room(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_detach_room(uuid, text, uuid) TO authenticated;

-- Current fantasy points of every team in a room, by person.
CREATE OR REPLACE FUNCTION public._league_room_points(p_kind text, p_room_id uuid)
RETURNS TABLE (user_id uuid, points numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_kind = 'draft' THEN
    RETURN QUERY SELECT m.user_id, cs.points FROM public._draft_current_standings(p_room_id) cs JOIN public.draft_members m ON m.id = cs.member_id;
  ELSE
    RETURN QUERY SELECT ru.user_id, cs.points FROM public._auction_current_standings(p_room_id) cs JOIN public.room_users ru ON ru.id = cs.room_user_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._league_room_points(text, uuid) FROM PUBLIC, anon, authenticated;

-- Freeze a room's result (p_on = true) or let it follow the live points again.
CREATE OR REPLACE FUNCTION public.league_freeze_room(p_league_id uuid, p_kind text, p_room_id uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.leagues WHERE id = p_league_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the league owner can freeze a result';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.league_rooms WHERE league_id = p_league_id AND kind = p_kind AND room_id = p_room_id) THEN
    RAISE EXCEPTION 'That room is not in this league';
  END IF;
  IF COALESCE(p_on, false) THEN
    UPDATE public.league_rooms
    SET frozen = COALESCE((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'points', r.points)) FROM public._league_room_points(p_kind, p_room_id) r), '[]'::jsonb)
    WHERE league_id = p_league_id AND kind = p_kind AND room_id = p_room_id;
  ELSE
    UPDATE public.league_rooms SET frozen = NULL WHERE league_id = p_league_id AND kind = p_kind AND room_id = p_room_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.league_freeze_room(uuid, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_freeze_room(uuid, text, uuid, boolean) TO authenticated;

-- ---- the table ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.league_standings(p_league_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  scoring integer[] := ARRAY[25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
  l public.leagues%ROWTYPE;
  r record;
  rooms_out jsonb := '[]'::jsonb;
  results jsonb;
  n_members integer;
  v_name text;
  v_event text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._is_league_member(p_league_id) THEN
    RAISE EXCEPTION 'You are not in this league';
  END IF;
  SELECT * INTO l FROM public.leagues WHERE id = p_league_id;

  FOR r IN SELECT * FROM public.league_rooms WHERE league_id = p_league_id ORDER BY added_at, room_id LOOP
    IF r.kind = 'draft' THEN
      SELECT name, pool INTO v_name, v_event FROM public.draft_rooms WHERE id = r.room_id;
    ELSE
      SELECT room_name, player_inventory_type INTO v_name, v_event FROM public.rooms WHERE id = r.room_id;
    END IF;
    IF v_name IS NULL THEN
      CONTINUE;  -- the room was deleted
    END IF;

    -- each league member's points in this room (frozen when frozen), ranked among members
    WITH pts AS (
      SELECT x.user_id, x.points
      FROM (
        SELECT (e->>'user_id')::uuid AS user_id, (e->>'points')::numeric AS points
        FROM jsonb_array_elements(COALESCE(r.frozen, '[]'::jsonb)) e
        WHERE r.frozen IS NOT NULL
        UNION ALL
        SELECT lp.user_id, lp.points FROM public._league_room_points(r.kind, r.room_id) lp WHERE r.frozen IS NULL
      ) x
      JOIN public.league_members lm ON lm.league_id = p_league_id AND lm.user_id = x.user_id
    ),
    ranked AS (
      SELECT p.user_id, p.points, (RANK() OVER (ORDER BY p.points DESC))::int AS place FROM pts p
    )
    SELECT COUNT(*)::int,
           COALESCE(jsonb_agg(jsonb_build_object(
             'user_id', rk.user_id,
             'username', lm.username,
             'points', rk.points,
             'place', rk.place,
             'league_points', COALESCE(scoring[rk.place], 0)
           ) ORDER BY rk.place, lm.username), '[]'::jsonb)
    INTO n_members, results
    FROM ranked rk JOIN public.league_members lm ON lm.league_id = p_league_id AND lm.user_id = rk.user_id;

    rooms_out := rooms_out || jsonb_build_array(jsonb_build_object(
      'kind', r.kind, 'room_id', r.room_id, 'name', v_name, 'event', v_event,
      'frozen', r.frozen IS NOT NULL, 'counts', n_members >= 2, 'results', results
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'league', jsonb_build_object('id', l.id, 'name', l.name, 'owner_id', l.owner_id, 'code', l.league_code, 'key', l.league_key),
    'scoring', to_jsonb(scoring),
    'rooms', rooms_out,
    'table', COALESCE((
      WITH res AS (
        SELECT (e->>'user_id')::uuid AS uid, (e->>'place')::int AS place, (e->>'league_points')::int AS lp, (e->>'points')::numeric AS pts
        FROM jsonb_array_elements(rooms_out) ro, jsonb_array_elements(ro->'results') e
        WHERE (ro->>'counts')::boolean
      ),
      tally AS (
        SELECT lm.user_id, lm.username,
               COALESCE(SUM(res.lp), 0)::int AS league_points,
               COALESCE(SUM(res.pts), 0) AS fantasy,
               (COUNT(*) FILTER (WHERE res.place = 1))::int AS wins,
               COUNT(res.uid)::int AS events
        FROM public.league_members lm LEFT JOIN res ON res.uid = lm.user_id
        WHERE lm.league_id = p_league_id
        GROUP BY lm.user_id, lm.username
      ),
      ranked AS (
        SELECT t.*, (RANK() OVER (ORDER BY t.league_points DESC, t.fantasy DESC))::int AS rnk FROM tally t
      )
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', k.user_id, 'username', k.username, 'league_points', k.league_points,
        'fantasy_points', k.fantasy, 'wins', k.wins, 'events', k.events, 'rank', k.rnk
      ) ORDER BY k.rnk, k.username)
      FROM ranked k
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.league_standings(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_standings(uuid) TO authenticated;

-- My leagues, with how many people and rooms each has.
CREATE OR REPLACE FUNCTION public.my_leagues()
RETURNS TABLE (id uuid, name text, league_code text, is_owner boolean, members integer, rooms integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT l.id, l.name, l.league_code, l.owner_id = auth.uid(),
         (SELECT COUNT(*)::int FROM public.league_members m WHERE m.league_id = l.id),
         (SELECT COUNT(*)::int FROM public.league_rooms r WHERE r.league_id = l.id)
  FROM public.leagues l
  WHERE public._is_league_member(l.id)
  ORDER BY l.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.my_leagues() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_leagues() TO authenticated;
