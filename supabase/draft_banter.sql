-- =============================================================================
-- Banter: an activity feed and emoji reactions for drafts. Safe to re-run.
-- Run after draft_trades.sql.
--
--   draft_activity   what happened, written by triggers: the draft started, a pick was made,
--                    a waiver swap was granted, a trade was accepted, the draft finished
--   draft_reactions  a member's emoji on an activity (up to 3 per activity, each once)
--
-- Members read both; only the functions below write reactions. A pick that is undone
-- disappears from the feed; a pick the host corrects is rewritten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.draft_activity (
  id bigserial PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES public.draft_rooms(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('started', 'pick', 'swap', 'trade', 'finished')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS draft_activity_draft_idx ON public.draft_activity (draft_id, id DESC);

CREATE TABLE IF NOT EXISTS public.draft_reactions (
  activity_id bigint NOT NULL REFERENCES public.draft_activity(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.draft_rooms(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.draft_members(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (activity_id, member_id, emoji)
);
CREATE INDEX IF NOT EXISTS draft_reactions_draft_idx ON public.draft_reactions (draft_id);

ALTER TABLE public.draft_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.draft_reactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS draft_activity_read ON public.draft_activity;
CREATE POLICY draft_activity_read ON public.draft_activity FOR SELECT TO authenticated USING (public._is_draft_member(draft_id));
DROP POLICY IF EXISTS draft_reactions_read ON public.draft_reactions;
CREATE POLICY draft_reactions_read ON public.draft_reactions FOR SELECT TO authenticated USING (public._is_draft_member(draft_id));
REVOKE ALL ON public.draft_activity, public.draft_reactions FROM anon, authenticated;
GRANT SELECT ON public.draft_activity, public.draft_reactions TO authenticated;

DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['draft_activity', 'draft_reactions', 'draft_trades'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

-- ---- writers (triggers) ------------------------------------------------------

CREATE OR REPLACE FUNCTION public._activity_on_pick()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- picks made during the draft; a trade rewrites pick rows after the draft and is not a pick
    IF current_setting('app.skip_pick_activity', true) = '1' THEN
      RETURN NEW;
    END IF;
    IF (SELECT status FROM public.draft_rooms WHERE id = NEW.draft_id) = 'DRAFTING' THEN
      INSERT INTO public.draft_activity (draft_id, kind, payload, created_at)
      VALUES (NEW.draft_id, 'pick', jsonb_build_object('pick_no', NEW.pick_no, 'member_id', NEW.member_id, 'player_id', NEW.player_id), now());
    END IF;
    RETURN NEW;
  ELSE
    -- an undone pick leaves the feed (a trade's delete and re-insert is skipped the same way)
    IF current_setting('app.skip_pick_activity', true) = '1' THEN
      RETURN OLD;
    END IF;
    DELETE FROM public.draft_activity
    WHERE draft_id = OLD.draft_id AND kind = 'pick' AND (payload ->> 'pick_no')::int = OLD.pick_no;
    RETURN OLD;
  END IF;
END;
$$;
DROP TRIGGER IF EXISTS activity_on_pick ON public.draft_picks;
CREATE TRIGGER activity_on_pick AFTER INSERT OR DELETE ON public.draft_picks FOR EACH ROW EXECUTE FUNCTION public._activity_on_pick();

CREATE OR REPLACE FUNCTION public._activity_on_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'LOBBY' AND NEW.status = 'DRAFTING' THEN
    INSERT INTO public.draft_activity (draft_id, kind) VALUES (NEW.id, 'started');
  ELSIF OLD.status <> 'DONE' AND NEW.status = 'DONE' THEN
    INSERT INTO public.draft_activity (draft_id, kind) VALUES (NEW.id, 'finished');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS activity_on_status ON public.draft_rooms;
CREATE TRIGGER activity_on_status AFTER UPDATE OF status ON public.draft_rooms FOR EACH ROW EXECUTE FUNCTION public._activity_on_status();

CREATE OR REPLACE FUNCTION public._activity_on_waiver()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'WON' AND OLD.status = 'PENDING' THEN
    INSERT INTO public.draft_activity (draft_id, kind, payload)
    VALUES (NEW.draft_id, 'swap', jsonb_build_object('member_id', NEW.member_id, 'add_player_id', NEW.add_player_id, 'drop_player_id', NEW.drop_player_id));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS activity_on_waiver ON public.draft_waiver_claims;
CREATE TRIGGER activity_on_waiver AFTER UPDATE OF status ON public.draft_waiver_claims FOR EACH ROW EXECUTE FUNCTION public._activity_on_waiver();

CREATE OR REPLACE FUNCTION public._activity_on_trade()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'ACCEPTED' AND OLD.status = 'PENDING' THEN
    INSERT INTO public.draft_activity (draft_id, kind, payload)
    VALUES (NEW.draft_id, 'trade', jsonb_build_object('from_member', NEW.from_member, 'to_member', NEW.to_member, 'give_player', NEW.give_player, 'get_player', NEW.get_player));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS activity_on_trade ON public.draft_trades;
CREATE TRIGGER activity_on_trade AFTER UPDATE OF status ON public.draft_trades FOR EACH ROW EXECUTE FUNCTION public._activity_on_trade();

-- A trade rewrites two pick rows (delete and insert); that must not show up as picks or undos.
-- Redefined here with the flag around the rewrite (everything else as in draft_trades.sql).
CREATE OR REPLACE FUNCTION public.draft_respond_trade(p_trade_id bigint, p_accept boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.draft_trades%ROWTYPE;
  d public.draft_rooms%ROWTYPE;
  v_err text;
  pk_a public.draft_picks%ROWTYPE;
  pk_b public.draft_picks%ROWTYPE;
  pp_give numeric;
  pp_get numeric;
  off_give numeric;
  off_get numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO t FROM public.draft_trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trade does not exist';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.draft_members WHERE id = t.to_member AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the team being asked can answer this trade';
  END IF;
  IF t.status <> 'PENDING' THEN
    RAISE EXCEPTION 'This trade is already %', lower(t.status);
  END IF;
  IF t.created_at < now() - interval '7 days' THEN
    UPDATE public.draft_trades SET status = 'EXPIRED', decided_at = now(), note = 'No answer within 7 days' WHERE id = t.id;
    RETURN 'EXPIRED';
  END IF;

  IF NOT COALESCE(p_accept, false) THEN
    UPDATE public.draft_trades SET status = 'REJECTED', decided_at = now() WHERE id = t.id;
    RETURN 'REJECTED';
  END IF;

  SELECT * INTO d FROM public.draft_rooms WHERE id = t.draft_id FOR UPDATE;
  SELECT * INTO pk_a FROM public.draft_picks WHERE draft_id = t.draft_id AND member_id = t.from_member AND player_id = t.give_player;
  SELECT * INTO pk_b FROM public.draft_picks WHERE draft_id = t.draft_id AND member_id = t.to_member AND player_id = t.get_player;
  IF NOT d.trades_enabled OR pk_a.id IS NULL OR pk_b.id IS NULL THEN
    UPDATE public.draft_trades SET status = 'CANCELLED', decided_at = now(), note = 'A player is no longer on that team' WHERE id = t.id;
    RETURN 'CANCELLED';
  END IF;
  v_err := COALESCE(public._draft_rule_violation(t.draft_id, t.from_member, t.get_player, t.give_player),
                    public._draft_rule_violation(t.draft_id, t.to_member, t.give_player, t.get_player));
  IF v_err IS NOT NULL THEN
    UPDATE public.draft_trades SET status = 'CANCELLED', decided_at = now(), note = v_err WHERE id = t.id;
    RETURN 'CANCELLED';
  END IF;

  SELECT COALESCE((SELECT points FROM public.player_points WHERE player_id = t.give_player), 0) INTO pp_give;
  SELECT COALESCE((SELECT points FROM public.player_points WHERE player_id = t.get_player), 0) INTO pp_get;
  SELECT COALESCE((SELECT points FROM public.draft_point_offsets WHERE draft_id = t.draft_id AND player_id = t.give_player), 0) INTO off_give;
  SELECT COALESCE((SELECT points FROM public.draft_point_offsets WHERE draft_id = t.draft_id AND player_id = t.get_player), 0) INTO off_get;

  INSERT INTO public.draft_member_bonus (member_id, draft_id, points, banked)
  VALUES (t.from_member, t.draft_id, 0, pp_give - off_give)
  ON CONFLICT (member_id) DO UPDATE SET banked = public.draft_member_bonus.banked + EXCLUDED.banked;
  INSERT INTO public.draft_member_bonus (member_id, draft_id, points, banked)
  VALUES (t.to_member, t.draft_id, 0, pp_get - off_get)
  ON CONFLICT (member_id) DO UPDATE SET banked = public.draft_member_bonus.banked + EXCLUDED.banked;
  INSERT INTO public.draft_point_offsets (draft_id, player_id, points)
  VALUES (t.draft_id, t.give_player, pp_give), (t.draft_id, t.get_player, pp_get)
  ON CONFLICT (draft_id, player_id) DO UPDATE SET points = EXCLUDED.points;

  PERFORM set_config('app.skip_pick_activity', '1', true);
  DELETE FROM public.draft_picks WHERE id IN (pk_a.id, pk_b.id);
  INSERT INTO public.draft_picks (draft_id, pick_no, member_id, player_id, picked_by, picked_at)
  VALUES (pk_a.draft_id, pk_a.pick_no, pk_a.member_id, t.get_player, NULL, pk_a.picked_at),
         (pk_b.draft_id, pk_b.pick_no, pk_b.member_id, t.give_player, NULL, pk_b.picked_at);
  PERFORM set_config('app.skip_pick_activity', '', true);

  UPDATE public.draft_captains SET captain_id = NULL WHERE member_id = t.from_member AND captain_id = t.give_player;
  UPDATE public.draft_captains SET vice_id = NULL WHERE member_id = t.from_member AND vice_id = t.give_player;
  UPDATE public.draft_captains SET pending_captain_id = NULL WHERE member_id = t.from_member AND pending_captain_id = t.give_player;
  UPDATE public.draft_captains SET pending_vice_id = NULL WHERE member_id = t.from_member AND pending_vice_id = t.give_player;
  UPDATE public.draft_captains SET captain_id = NULL WHERE member_id = t.to_member AND captain_id = t.get_player;
  UPDATE public.draft_captains SET vice_id = NULL WHERE member_id = t.to_member AND vice_id = t.get_player;
  UPDATE public.draft_captains SET pending_captain_id = NULL WHERE member_id = t.to_member AND pending_captain_id = t.get_player;
  UPDATE public.draft_captains SET pending_vice_id = NULL WHERE member_id = t.to_member AND pending_vice_id = t.get_player;

  UPDATE public.draft_trades SET status = 'ACCEPTED', decided_at = now() WHERE id = t.id;
  UPDATE public.draft_trades
  SET status = 'CANCELLED', decided_at = now(), note = 'A player in this proposal was traded'
  WHERE draft_id = t.draft_id AND status = 'PENDING' AND id <> t.id
    AND (give_player IN (t.give_player, t.get_player) OR get_player IN (t.give_player, t.get_player));
  UPDATE public.draft_rooms SET updated_at = now() WHERE id = t.draft_id;
  RETURN 'ACCEPTED';
END;
$$;
REVOKE ALL ON FUNCTION public.draft_respond_trade(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_respond_trade(bigint, boolean) TO authenticated;

-- A host's correction of a pick also corrects the feed (everything else as in draft_admin.sql).
CREATE OR REPLACE FUNCTION public.draft_host_replace_pick(p_draft_id uuid, p_pick_no integer, p_player_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pool text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'Only the host can change a pick';
  END IF;
  SELECT pool INTO v_pool FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.draft_picks WHERE draft_id = p_draft_id AND pick_no = p_pick_no) THEN
    RAISE EXCEPTION 'There is no pick number %', p_pick_no + 1;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.draft_pool_players WHERE id = p_player_id AND pool = v_pool) THEN
    RAISE EXCEPTION 'That player is not in this pool';
  END IF;
  IF EXISTS (SELECT 1 FROM public.draft_picks WHERE draft_id = p_draft_id AND player_id = p_player_id) THEN
    RAISE EXCEPTION 'That player has already been picked';
  END IF;
  -- an UPDATE, so the pick timer (reset on insert/delete only) keeps running
  UPDATE public.draft_picks SET player_id = p_player_id, picked_by = auth.uid()
  WHERE draft_id = p_draft_id AND pick_no = p_pick_no;
  UPDATE public.draft_activity
  SET payload = jsonb_set(payload, '{player_id}', to_jsonb(p_player_id))
  WHERE draft_id = p_draft_id AND kind = 'pick' AND (payload ->> 'pick_no')::int = p_pick_no;
  UPDATE public.draft_rooms SET updated_at = now() WHERE id = p_draft_id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_host_replace_pick(uuid, integer, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_host_replace_pick(uuid, integer, bigint) TO authenticated;

-- ---- reactions -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.draft_react(p_activity_id bigint, p_emoji text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft uuid;
  v_member uuid;
  removed integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_emoji IS NULL OR NOT (p_emoji = ANY (ARRAY['🔥', '😂', '👏', '😬', '🤔', '💀'])) THEN
    RAISE EXCEPTION 'That reaction is not available';
  END IF;
  SELECT draft_id INTO v_draft FROM public.draft_activity WHERE id = p_activity_id;
  IF v_draft IS NULL THEN
    RAISE EXCEPTION 'That event does not exist';
  END IF;
  SELECT id INTO v_member FROM public.draft_members WHERE draft_id = v_draft AND user_id = auth.uid();
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;

  DELETE FROM public.draft_reactions WHERE activity_id = p_activity_id AND member_id = v_member AND emoji = p_emoji;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed > 0 THEN
    RETURN false;  -- the reaction was taken back
  END IF;
  IF (SELECT COUNT(*) FROM public.draft_reactions WHERE activity_id = p_activity_id AND member_id = v_member) >= 3 THEN
    RAISE EXCEPTION 'You can add at most 3 reactions to one event';
  END IF;
  INSERT INTO public.draft_reactions (activity_id, draft_id, member_id, emoji) VALUES (p_activity_id, v_draft, v_member, p_emoji);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_react(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_react(bigint, text) TO authenticated;

-- The feed, newest first, with reaction counts and which ones are mine.
CREATE OR REPLACE FUNCTION public.draft_feed(p_draft_id uuid, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._is_draft_member(p_draft_id) THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;
  SELECT id INTO v_me FROM public.draft_members WHERE draft_id = p_draft_id AND user_id = auth.uid();
  RETURN COALESCE((
    SELECT jsonb_agg(row ORDER BY (row ->> 'id')::bigint DESC)
    FROM (
      SELECT jsonb_build_object(
        'id', a.id, 'kind', a.kind, 'payload', a.payload, 'created_at', a.created_at,
        'reactions', COALESCE((SELECT jsonb_object_agg(emoji, n) FROM (SELECT emoji, COUNT(*) AS n FROM public.draft_reactions r WHERE r.activity_id = a.id GROUP BY emoji) x), '{}'::jsonb),
        'mine', COALESCE((SELECT jsonb_agg(emoji) FROM public.draft_reactions r WHERE r.activity_id = a.id AND r.member_id = v_me), '[]'::jsonb)
      ) AS row
      FROM public.draft_activity a
      WHERE a.draft_id = p_draft_id
      ORDER BY a.id DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300)
    ) t
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.draft_feed(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_feed(uuid, integer) TO authenticated;

-- Drafts that began before the feed existed get their picks as history (once).
INSERT INTO public.draft_activity (draft_id, kind, payload, created_at)
SELECT pk.draft_id, 'pick', jsonb_build_object('pick_no', pk.pick_no, 'member_id', pk.member_id, 'player_id', pk.player_id), pk.picked_at
FROM public.draft_picks pk
WHERE NOT EXISTS (SELECT 1 FROM public.draft_activity a WHERE a.draft_id = pk.draft_id)
ORDER BY pk.draft_id, pk.pick_no;
