-- =============================================================================
-- Web push notifications. Safe to re-run.
-- Run after draft_waivers.sql and auction_fantasy.sql.
--
--   push_subscriptions   one row per browser/device a user turned notifications on for,
--                        with their choices (turn / recap / waivers / auction)
--   push_sent            what was already sent, so nothing is sent twice
--
-- A signed-in user manages only their own subscriptions through the functions below.
-- The server (service role) reads targets, records sends and drops dead subscriptions.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  prefs jsonb NOT NULL DEFAULT '{"turn": true, "recap": true, "waivers": true, "auction": true}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS public.push_sent (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_sent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions, public.push_sent FROM anon, authenticated;
-- no direct access: everything goes through the functions below

CREATE OR REPLACE FUNCTION public.push_save_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_endpoint IS NULL OR p_endpoint !~ '^https://' OR length(p_endpoint) > 1000 OR COALESCE(length(p_p256dh), 0) = 0 OR COALESCE(length(p_auth), 0) = 0 THEN
    RAISE EXCEPTION 'Invalid push subscription';
  END IF;
  -- a browser keeps its endpoint when a different person signs in: it now belongs to the new user
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 200))
  ON CONFLICT (endpoint) DO UPDATE
  SET user_id = auth.uid(), p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent;
END;
$$;
REVOKE ALL ON FUNCTION public.push_save_subscription(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_save_subscription(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.push_remove_subscription(p_endpoint text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.push_remove_subscription(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_remove_subscription(text) TO authenticated;

-- My choices for this device's subscription, or null when it is not subscribed.
CREATE OR REPLACE FUNCTION public.push_get_prefs(p_endpoint text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT prefs FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.push_get_prefs(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_get_prefs(text) TO authenticated;

-- (the first version took four arguments; auction messages added a fifth)
DROP FUNCTION IF EXISTS public.push_set_prefs(text, boolean, boolean, boolean);
CREATE OR REPLACE FUNCTION public.push_set_prefs(p_endpoint text, p_turn boolean, p_recap boolean, p_waivers boolean, p_auction boolean DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.push_subscriptions
  SET prefs = jsonb_build_object(
    'turn', COALESCE(p_turn, true),
    'recap', COALESCE(p_recap, true),
    'waivers', COALESCE(p_waivers, true),
    -- left out: keep what the device had (new devices want auction messages)
    'auction', COALESCE(p_auction, (prefs ->> 'auction')::boolean, true)
  )
  WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.push_set_prefs(text, boolean, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_set_prefs(text, boolean, boolean, boolean, boolean) TO authenticated;

-- ---- for the server only (service role) ----

-- Subscriptions of these users that want this kind of message.
CREATE OR REPLACE FUNCTION public.push_targets(p_user_ids uuid[], p_kind text)
RETURNS TABLE (user_id uuid, endpoint text, p256dh text, auth text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.user_id, s.endpoint, s.p256dh, s.auth
  FROM public.push_subscriptions s
  WHERE s.user_id = ANY(p_user_ids) AND COALESCE((s.prefs ->> p_kind)::boolean, true);
$$;
REVOKE ALL ON FUNCTION public.push_targets(uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_targets(uuid[], text) TO service_role;

-- True the first time a (user, key) is recorded, false when it was already sent.
CREATE OR REPLACE FUNCTION public.push_claim(p_user_id uuid, p_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  INSERT INTO public.push_sent (user_id, key) VALUES (p_user_id, p_key) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.push_claim(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_claim(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.push_drop(p_endpoint text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint;
$$;
REVOKE ALL ON FUNCTION public.push_drop(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_drop(text) TO service_role;

-- Old send records are of no use after a while.
CREATE OR REPLACE FUNCTION public.push_prune()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM public.push_sent WHERE sent_at < now() - interval '60 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.push_prune() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_prune() TO service_role;

-- Everyone's standing after today's update, with the day before, for the recap message.
CREATE OR REPLACE FUNCTION public.daily_recap_rows(p_pool text)
RETURNS TABLE (user_id uuid, kind text, room_id uuid, room_name text, rank integer, prev_rank integer, points numeric, prev_points numeric, teams integer, day date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH today AS (SELECT public._points_day() AS d),
  drafts AS (
    SELECT m.user_id, 'draft'::text AS kind, r.id AS room_id, r.name AS room_name,
           s.rank, p.rank AS prev_rank, s.points, p.points AS prev_points,
           (SELECT COUNT(*)::int FROM public.draft_members mm WHERE mm.draft_id = r.id) AS teams, s.day
    FROM public.draft_rooms r
    JOIN public.draft_members m ON m.draft_id = r.id
    JOIN public.draft_standings_daily s ON s.draft_id = r.id AND s.member_id = m.id AND s.day = (SELECT d FROM today)
    LEFT JOIN public.draft_standings_daily p ON p.draft_id = r.id AND p.member_id = m.id
         AND p.day = (SELECT MAX(x.day) FROM public.draft_standings_daily x WHERE x.draft_id = r.id AND x.day < s.day)
    WHERE r.pool = p_pool AND r.status <> 'LOBBY'
  ),
  auctions AS (
    SELECT ru.user_id, 'auction'::text, rm.id, rm.room_name,
           s.rank, p.rank, s.points, p.points,
           (SELECT COUNT(*)::int FROM public.room_users x WHERE x.room_id = rm.id), s.day
    FROM public.rooms rm
    JOIN public.room_users ru ON ru.room_id = rm.id
    JOIN public.auction_standings_daily s ON s.room_id = rm.id AND s.room_user_id = ru.id AND s.day = (SELECT d FROM today)
    LEFT JOIN public.auction_standings_daily p ON p.room_id = rm.id AND p.room_user_id = ru.id
         AND p.day = (SELECT MAX(x.day) FROM public.auction_standings_daily x WHERE x.room_id = rm.id AND x.day < s.day)
    WHERE rm.player_inventory_type = p_pool
  )
  SELECT * FROM drafts UNION ALL SELECT * FROM auctions;
$$;
REVOKE ALL ON FUNCTION public.daily_recap_rows(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_recap_rows(text) TO service_role;

-- Waiver claims decided in the last few minutes, for the "your claim won / lost" message.
CREATE OR REPLACE FUNCTION public.recent_waiver_results(p_minutes integer DEFAULT 30)
RETURNS TABLE (claim_id bigint, user_id uuid, status text, note text, room_id uuid, room_name text, add_name text, drop_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT w.id, m.user_id, w.status, w.note, d.id, d.name, pa.player_name, pd.player_name
  FROM public.draft_waiver_claims w
  JOIN public.draft_members m ON m.id = w.member_id
  JOIN public.draft_rooms d ON d.id = w.draft_id
  JOIN public.draft_pool_players pa ON pa.id = w.add_player_id
  JOIN public.draft_pool_players pd ON pd.id = w.drop_player_id
  WHERE w.status IN ('WON', 'LOST') AND w.processed_at > now() - make_interval(mins => p_minutes);
$$;
REVOKE ALL ON FUNCTION public.recent_waiver_results(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recent_waiver_results(integer) TO service_role;
