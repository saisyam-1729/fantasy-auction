-- =============================================================================
-- Trades between teams, for finished drafts. Safe to re-run.
-- Run after squad_rules.sql.
--
-- Rules (defaults):
--   * A host switches trades on (like waivers); trades work once the draft is DONE.
--   * A team proposes a one-for-one swap: "my player X for your player Y".
--     A team may have at most 3 proposals waiting. A proposal lasts 7 days.
--   * Only the other team can accept or reject; the proposer can cancel.
--   * Accepting swaps the two players at once. Each team keeps what its departing player
--     earned for it (banked), and the incoming player counts only from the swap. A traded
--     Captain / Vice-captain is cleared.
--   * Squad rules (squad_rules.sql) must hold for both teams after the swap, when proposing
--     and again when accepting.
--   * Other proposals that involve either player are cancelled. Only accepted trades are
--     visible to everyone; pending ones are visible to the two teams.
-- =============================================================================

ALTER TABLE public.draft_rooms ADD COLUMN IF NOT EXISTS trades_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.draft_trades (
  id bigserial PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES public.draft_rooms(id) ON DELETE CASCADE,
  from_member uuid NOT NULL REFERENCES public.draft_members(id) ON DELETE CASCADE,
  to_member uuid NOT NULL REFERENCES public.draft_members(id) ON DELETE CASCADE,
  give_player bigint NOT NULL REFERENCES public.draft_pool_players(id) ON DELETE CASCADE,
  get_player bigint NOT NULL REFERENCES public.draft_pool_players(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CHECK (from_member <> to_member)
);
CREATE INDEX IF NOT EXISTS draft_trades_draft_idx ON public.draft_trades (draft_id, status);

ALTER TABLE public.draft_trades ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS draft_trades_read ON public.draft_trades;
CREATE POLICY draft_trades_read ON public.draft_trades
  FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.draft_members m WHERE m.id IN (from_member, to_member) AND m.user_id = auth.uid())
    OR (status = 'ACCEPTED' AND public._is_draft_member(draft_id))
  );
REVOKE ALL ON public.draft_trades FROM anon, authenticated;
GRANT SELECT ON public.draft_trades TO authenticated;

CREATE OR REPLACE FUNCTION public.draft_set_trades_enabled(p_draft_id uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'Only the host can switch trades on or off';
  END IF;
  UPDATE public.draft_rooms SET trades_enabled = COALESCE(p_on, false), updated_at = now() WHERE id = p_draft_id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_set_trades_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_set_trades_enabled(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.draft_propose_trade(p_draft_id uuid, p_give bigint, p_get bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.draft_rooms%ROWTYPE;
  v_me uuid;
  v_other uuid;
  v_err text;
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO d FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  SELECT id INTO v_me FROM public.draft_members WHERE draft_id = p_draft_id AND user_id = auth.uid();
  IF NOT FOUND OR v_me IS NULL THEN
    RAISE EXCEPTION 'You are not in this draft';
  END IF;
  IF NOT d.trades_enabled THEN
    RAISE EXCEPTION 'Trades are not switched on for this draft';
  END IF;
  IF d.status <> 'DONE' THEN
    RAISE EXCEPTION 'Trades open once the draft is finished';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.draft_picks WHERE draft_id = p_draft_id AND member_id = v_me AND player_id = p_give) THEN
    RAISE EXCEPTION 'You can only trade away one of your own players';
  END IF;
  SELECT member_id INTO v_other FROM public.draft_picks WHERE draft_id = p_draft_id AND player_id = p_get;
  IF v_other IS NULL THEN
    RAISE EXCEPTION 'That player is not on a team';
  END IF;
  IF v_other = v_me THEN
    RAISE EXCEPTION 'That player is already on your team';
  END IF;
  IF EXISTS (SELECT 1 FROM public.draft_trades WHERE draft_id = p_draft_id AND status = 'PENDING' AND (give_player IN (p_give, p_get) OR get_player IN (p_give, p_get))) THEN
    RAISE EXCEPTION 'One of those players is already in a pending trade';
  END IF;
  IF (SELECT COUNT(*) FROM public.draft_trades WHERE draft_id = p_draft_id AND from_member = v_me AND status = 'PENDING') >= 3 THEN
    RAISE EXCEPTION 'You can have at most 3 proposals waiting';
  END IF;

  v_err := public._draft_rule_violation(p_draft_id, v_me, p_get, p_give);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'Your squad would break the rules: %', v_err;
  END IF;
  v_err := public._draft_rule_violation(p_draft_id, v_other, p_give, p_get);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'Their squad would break the rules: %', v_err;
  END IF;

  INSERT INTO public.draft_trades (draft_id, from_member, to_member, give_player, get_player)
  VALUES (p_draft_id, v_me, v_other, p_give, p_get)
  RETURNING id INTO v_id;
  UPDATE public.draft_rooms SET updated_at = now() WHERE id = p_draft_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_propose_trade(uuid, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_propose_trade(uuid, bigint, bigint) TO authenticated;

-- Accept or reject a proposal made to my team. Returns the final status.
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
  pk_a public.draft_picks%ROWTYPE;  -- the proposer's pick row (holds give_player)
  pk_b public.draft_picks%ROWTYPE;  -- the other team's pick row (holds get_player)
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

  -- each team keeps what its departing player earned for it
  INSERT INTO public.draft_member_bonus (member_id, draft_id, points, banked)
  VALUES (t.from_member, t.draft_id, 0, pp_give - off_give)
  ON CONFLICT (member_id) DO UPDATE SET banked = public.draft_member_bonus.banked + EXCLUDED.banked;
  INSERT INTO public.draft_member_bonus (member_id, draft_id, points, banked)
  VALUES (t.to_member, t.draft_id, 0, pp_get - off_get)
  ON CONFLICT (member_id) DO UPDATE SET banked = public.draft_member_bonus.banked + EXCLUDED.banked;
  -- both players count from this moment for their new team
  INSERT INTO public.draft_point_offsets (draft_id, player_id, points)
  VALUES (t.draft_id, t.give_player, pp_give), (t.draft_id, t.get_player, pp_get)
  ON CONFLICT (draft_id, player_id) DO UPDATE SET points = EXCLUDED.points;

  -- swap the players on the two pick rows (a unique key on (draft, player) forbids a direct swap)
  DELETE FROM public.draft_picks WHERE id IN (pk_a.id, pk_b.id);
  INSERT INTO public.draft_picks (draft_id, pick_no, member_id, player_id, picked_by, picked_at)
  VALUES (pk_a.draft_id, pk_a.pick_no, pk_a.member_id, t.get_player, NULL, pk_a.picked_at),
         (pk_b.draft_id, pk_b.pick_no, pk_b.member_id, t.give_player, NULL, pk_b.picked_at);

  UPDATE public.draft_captains SET captain_id = NULL WHERE member_id = t.from_member AND captain_id = t.give_player;
  UPDATE public.draft_captains SET vice_id = NULL WHERE member_id = t.from_member AND vice_id = t.give_player;
  UPDATE public.draft_captains SET pending_captain_id = NULL WHERE member_id = t.from_member AND pending_captain_id = t.give_player;
  UPDATE public.draft_captains SET pending_vice_id = NULL WHERE member_id = t.from_member AND pending_vice_id = t.give_player;
  UPDATE public.draft_captains SET captain_id = NULL WHERE member_id = t.to_member AND captain_id = t.get_player;
  UPDATE public.draft_captains SET vice_id = NULL WHERE member_id = t.to_member AND vice_id = t.get_player;
  UPDATE public.draft_captains SET pending_captain_id = NULL WHERE member_id = t.to_member AND pending_captain_id = t.get_player;
  UPDATE public.draft_captains SET pending_vice_id = NULL WHERE member_id = t.to_member AND pending_vice_id = t.get_player;

  UPDATE public.draft_trades SET status = 'ACCEPTED', decided_at = now() WHERE id = t.id;
  -- proposals that involve either player can no longer happen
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

CREATE OR REPLACE FUNCTION public.draft_cancel_trade(p_trade_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.draft_trades%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO t FROM public.draft_trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.draft_members WHERE id = t.from_member AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the team that proposed a trade can cancel it';
  END IF;
  IF t.status <> 'PENDING' THEN
    RAISE EXCEPTION 'This trade is already %', lower(t.status);
  END IF;
  UPDATE public.draft_trades SET status = 'CANCELLED', decided_at = now(), note = 'Cancelled by the proposer' WHERE id = t.id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_cancel_trade(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_cancel_trade(bigint) TO authenticated;
