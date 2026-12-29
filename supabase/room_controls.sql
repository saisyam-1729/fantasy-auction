-- =============================================================================
-- Host controls and chat extras. Safe to re-run. Run after room_chat.sql and cohost.sql.
--
--   admin_remove_member   an auction host removes a member before the auction runs
--                         (not the owner, not anyone who has bought a player)
--   draft_transfer_host   a draft host hands the draft to another member; the old host
--                         stays a host
--   chat_delete           the author, or a host of the room, removes a message; the text
--                         is wiped and the row stays as "message removed"
--   chat_react            toggle an emoji reaction (one of a fixed set) on a message
--   chat_send             now also records @mentions: @username or @team name of members
-- =============================================================================

-- ---- auction: remove a member
CREATE OR REPLACE FUNCTION public.admin_remove_member(p_room_id uuid, p_room_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target public.room_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._auction_is_room_admin(p_room_id) THEN
    RAISE EXCEPTION 'Only a host can remove a member';
  END IF;
  PERFORM 1 FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  SELECT * INTO target FROM public.room_users WHERE id = p_room_user_id AND room_id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That player is not in this room';
  END IF;
  IF target.user_id = (SELECT admin_user_id FROM public.rooms WHERE id = p_room_id) THEN
    RAISE EXCEPTION 'The room owner cannot be removed. Hand over the room first.';
  END IF;
  IF target.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Use Leave to leave the room yourself';
  END IF;
  IF EXISTS (SELECT 1 FROM public.live_auction_state s WHERE s.room_id = p_room_id AND s.is_active) THEN
    RAISE EXCEPTION 'Members cannot be removed while the auction is running';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_squads us WHERE us.room_user_id = p_room_user_id) THEN
    RAISE EXCEPTION 'They already have players, so they stay in the room';
  END IF;
  DELETE FROM public.room_users WHERE id = p_room_user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_remove_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_remove_member(uuid, uuid) TO authenticated;

-- ---- draft: hand over the host
CREATE OR REPLACE FUNCTION public.draft_transfer_host(p_draft_id uuid, p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target public.draft_members%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public._draft_is_host(p_draft_id) THEN
    RAISE EXCEPTION 'Only the host can hand over the draft';
  END IF;
  PERFORM 1 FROM public.draft_rooms WHERE id = p_draft_id FOR UPDATE;
  SELECT * INTO target FROM public.draft_members WHERE id = p_member_id AND draft_id = p_draft_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That player is not in this draft';
  END IF;
  UPDATE public.draft_rooms SET owner_id = target.user_id, updated_at = now() WHERE id = p_draft_id;
  UPDATE public.draft_members SET is_host = true WHERE id = p_member_id;
END;
$$;
REVOKE ALL ON FUNCTION public.draft_transfer_host(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.draft_transfer_host(uuid, uuid) TO authenticated;

-- ---- chat: removed messages, reactions, mentions
ALTER TABLE public.room_chat ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.room_chat ADD COLUMN IF NOT EXISTS reactions jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.room_chat ADD COLUMN IF NOT EXISTS mentions uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.room_chat DROP CONSTRAINT IF EXISTS room_chat_body_check;
ALTER TABLE public.room_chat DROP CONSTRAINT IF EXISTS room_chat_body_len;
ALTER TABLE public.room_chat ADD CONSTRAINT room_chat_body_len CHECK (deleted_at IS NOT NULL OR length(body) BETWEEN 1 AND 280);

-- is the caller a host of the message's room?
CREATE OR REPLACE FUNCTION public._chat_is_host(c public.room_chat)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE WHEN c.draft_id IS NOT NULL THEN public._draft_is_host(c.draft_id) ELSE public._auction_is_room_admin(c.auction_room_id) END;
$$;
REVOKE ALL ON FUNCTION public._chat_is_host(public.room_chat) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_delete(p_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.room_chat%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO c FROM public.room_chat WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such message';
  END IF;
  IF c.user_id <> auth.uid() AND NOT public._chat_is_host(c) THEN
    RAISE EXCEPTION 'Only the author or a host can remove a message';
  END IF;
  UPDATE public.room_chat SET deleted_at = now(), body = '', reactions = '{}'::jsonb, mentions = '{}' WHERE id = p_id AND deleted_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_delete(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_delete(bigint) TO authenticated;

-- reactions: {"🔥": ["<user id>", ...], ...}
CREATE OR REPLACE FUNCTION public.chat_react(p_id bigint, p_emoji text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.room_chat%ROWTYPE;
  v_me text := auth.uid()::text;
  v_list jsonb;
  v_new jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_emoji IS NULL OR NOT (p_emoji = ANY (ARRAY['👍', '😂', '🔥', '😮', '😢', '👏'])) THEN
    RAISE EXCEPTION 'That reaction is not available';
  END IF;
  SELECT * INTO c FROM public.room_chat WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT ((c.draft_id IS NOT NULL AND public._is_draft_member(c.draft_id)) OR (c.auction_room_id IS NOT NULL AND public._is_room_member(c.auction_room_id))) THEN
    RAISE EXCEPTION 'No such message';
  END IF;
  IF c.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'That message was removed';
  END IF;
  v_list := COALESCE(c.reactions -> p_emoji, '[]'::jsonb);
  IF v_list ? v_me THEN
    v_list := (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements_text(v_list) x WHERE x <> v_me);
  ELSE
    v_list := v_list || to_jsonb(v_me);
  END IF;
  v_new := CASE WHEN jsonb_array_length(v_list) = 0 THEN c.reactions - p_emoji ELSE jsonb_set(c.reactions, ARRAY[p_emoji], v_list) END;
  UPDATE public.room_chat SET reactions = v_new WHERE id = p_id;
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_react(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_react(bigint, text) TO authenticated;

-- members someone can @mention in a room: user id and the handles that reach them
CREATE OR REPLACE FUNCTION public._chat_handles(p_kind text, p_room uuid)
RETURNS TABLE (user_id uuid, handle text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.user_id, lower(h) FROM public.draft_members m
  CROSS JOIN LATERAL unnest(ARRAY[m.username, regexp_replace(COALESCE(m.team_name, ''), '\s+', '', 'g')]) h
  WHERE p_kind = 'draft' AND m.draft_id = p_room AND COALESCE(h, '') <> ''
  UNION
  SELECT ru.user_id, lower(h) FROM public.room_users ru
  CROSS JOIN LATERAL unnest(ARRAY[ru.username, regexp_replace(COALESCE(ru.team_name, ''), '\s+', '', 'g')]) h
  WHERE p_kind = 'auction' AND ru.room_id = p_room AND COALESCE(h, '') <> '';
$$;
REVOKE ALL ON FUNCTION public._chat_handles(text, uuid) FROM PUBLIC, anon, authenticated;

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
  v_mentions uuid[];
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

  -- @mentions: "@name" matched (case-insensitively) to a member's username or team name without spaces
  SELECT COALESCE(array_agg(DISTINCT h.user_id), '{}') INTO v_mentions
  FROM regexp_matches(v_body, '@([[:alnum:]_.-]+)', 'g') AS t(m)
  JOIN public._chat_handles(p_kind, p_room) h ON h.handle = lower(t.m[1])
  WHERE h.user_id <> auth.uid();

  INSERT INTO public.room_chat (draft_id, auction_room_id, user_id, name, body, mentions)
  VALUES (CASE WHEN p_kind = 'draft' THEN p_room END, CASE WHEN p_kind = 'auction' THEN p_room END, auth.uid(), left(v_name, 40), v_body, v_mentions)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_send(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_send(text, uuid, text) TO authenticated;
