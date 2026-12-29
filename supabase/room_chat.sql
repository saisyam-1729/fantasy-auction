-- =============================================================================
-- Room chat: short text messages inside a draft or an auction room. Safe to re-run.
-- Run after draft.sql and the auction files (scripts/db-apply.cjs order).
--
-- Members read their room's messages (live, through realtime); nobody writes the table
-- directly: chat_send() checks membership, trims the text (1 to 280 characters), signs
-- it with your team or user name and allows at most 5 messages in 10 seconds.
-- Messages go when their room is deleted. room_controls.sql replaces chat_send (adds @mentions).
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.room_chat (
  id bigserial PRIMARY KEY,
  draft_id uuid REFERENCES public.draft_rooms(id) ON DELETE CASCADE,
  auction_room_id uuid REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((draft_id IS NULL) <> (auction_room_id IS NULL))
);
CREATE INDEX IF NOT EXISTS room_chat_draft ON public.room_chat (draft_id, id DESC) WHERE draft_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS room_chat_auction ON public.room_chat (auction_room_id, id DESC) WHERE auction_room_id IS NOT NULL;

ALTER TABLE public.room_chat ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS room_chat_select_member ON public.room_chat;
CREATE POLICY room_chat_select_member ON public.room_chat
  FOR SELECT TO authenticated
  USING (
    (draft_id IS NOT NULL AND public._is_draft_member(draft_id))
    OR (auction_room_id IS NOT NULL AND public._is_room_member(auction_room_id))
  );
REVOKE ALL ON public.room_chat FROM anon, authenticated;
GRANT SELECT ON public.room_chat TO authenticated;

-- p_kind: 'draft' (p_room = draft_rooms.id) or 'auction' (p_room = rooms.id)
CREATE OR REPLACE FUNCTION public.chat_send(p_kind text, p_room uuid, p_body text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_body text := btrim(regexp_replace(COALESCE(p_body, ''), '[[:space:]]+', ' ', 'g'));
  v_name text;
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF length(v_body) = 0 THEN
    RAISE EXCEPTION 'Write a message first';
  END IF;
  IF length(v_body) > 280 THEN
    RAISE EXCEPTION 'Keep it under 280 characters';
  END IF;

  IF p_kind = 'draft' THEN
    SELECT COALESCE(NULLIF(btrim(COALESCE(m.team_emoji, '') || ' ' || COALESCE(m.team_name, '')), ''), m.username)
      INTO v_name
    FROM public.draft_members m WHERE m.draft_id = p_room AND m.user_id = auth.uid();
  ELSIF p_kind = 'auction' THEN
    SELECT ru.username INTO v_name FROM public.room_users ru WHERE ru.room_id = p_room AND ru.user_id = auth.uid();
  ELSE
    RAISE EXCEPTION 'Unknown room kind %', p_kind;
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'You are not in this room';
  END IF;

  IF (SELECT count(*) FROM public.room_chat c
      WHERE c.user_id = auth.uid() AND c.created_at > now() - interval '10 seconds'
        AND (c.draft_id = p_room OR c.auction_room_id = p_room)) >= 5 THEN
    RAISE EXCEPTION 'Slow down a little: at most 5 messages in 10 seconds';
  END IF;

  INSERT INTO public.room_chat (draft_id, auction_room_id, user_id, name, body)
  VALUES (CASE WHEN p_kind = 'draft' THEN p_room END, CASE WHEN p_kind = 'auction' THEN p_room END, auth.uid(), left(v_name, 40), v_body)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_send(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_send(text, uuid, text) TO authenticated;

-- live delivery to the room (realtime applies the SELECT policy above)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'room_chat') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.room_chat;
  END IF;
END $$;
