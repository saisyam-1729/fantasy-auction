-- =============================================================================
-- Injured or unavailable players, marked by a room's host. Safe to re-run.
-- Run after room_controls.sql.
--
-- A host of a draft or an auction room can mark a player 'doubtful', 'injured' or 'out', with
-- a short note ("hamstring, back next week"). Every member of that room sees the badge. It is
-- per room: hosts of other rooms decide for themselves. Clearing a mark sets 'fit' (an update,
-- so live listeners filtered by room hear it). player_key is the draft pool player id
-- (drafts) or the room_players id of the lot (auctions), as text.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.player_status (
  id bigserial PRIMARY KEY,
  draft_id uuid REFERENCES public.draft_rooms(id) ON DELETE CASCADE,
  auction_room_id uuid REFERENCES public.rooms(id) ON DELETE CASCADE,
  player_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('doubtful', 'injured', 'out', 'fit')),
  note text CHECK (note IS NULL OR length(note) <= 80),
  set_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((draft_id IS NULL) <> (auction_room_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS player_status_draft ON public.player_status (draft_id, player_key) WHERE draft_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS player_status_auction ON public.player_status (auction_room_id, player_key) WHERE auction_room_id IS NOT NULL;

ALTER TABLE public.player_status ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS player_status_read ON public.player_status;
CREATE POLICY player_status_read ON public.player_status
  FOR SELECT TO authenticated
  USING (
    (draft_id IS NOT NULL AND public._is_draft_member(draft_id))
    OR (auction_room_id IS NOT NULL AND public._is_room_member(auction_room_id))
  );
REVOKE ALL ON public.player_status FROM anon, authenticated;
GRANT SELECT ON public.player_status TO authenticated;

-- p_status NULL clears the mark (stored as 'fit')
CREATE OR REPLACE FUNCTION public.set_player_status(p_kind text, p_room uuid, p_key text, p_status text, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_kind = 'draft' THEN
    IF NOT public._draft_is_host(p_room) THEN
      RAISE EXCEPTION 'Only the host can mark players';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.draft_rooms d JOIN public.draft_pool_players p ON p.pool = d.pool WHERE d.id = p_room AND p.id::text = p_key) THEN
      RAISE EXCEPTION 'That player is not in this draft';
    END IF;
  ELSIF p_kind = 'auction' THEN
    IF NOT public._auction_is_room_admin(p_room) THEN
      RAISE EXCEPTION 'Only the host can mark players';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.room_players rp WHERE rp.room_id = p_room AND rp.id::text = p_key) THEN
      RAISE EXCEPTION 'That player is not in this room';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown room kind %', p_kind;
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('doubtful', 'injured', 'out') THEN
    RAISE EXCEPTION 'Use doubtful, injured or out';
  END IF;
  IF length(COALESCE(v_note, '')) > 80 THEN
    RAISE EXCEPTION 'Keep the note under 80 characters';
  END IF;

  IF p_kind = 'draft' THEN
    INSERT INTO public.player_status (draft_id, player_key, status, note, set_by)
    VALUES (p_room, p_key, COALESCE(p_status, 'fit'), v_note, auth.uid())
    ON CONFLICT (draft_id, player_key) WHERE draft_id IS NOT NULL
    DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now();
  ELSE
    INSERT INTO public.player_status (auction_room_id, player_key, status, note, set_by)
    VALUES (p_room, p_key, COALESCE(p_status, 'fit'), v_note, auth.uid())
    ON CONFLICT (auction_room_id, player_key) WHERE auction_room_id IS NOT NULL
    DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_player_status(text, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_player_status(text, uuid, text, text, text) TO authenticated;

-- live updates for the badge
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'player_status') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.player_status;
  END IF;
END $$;
