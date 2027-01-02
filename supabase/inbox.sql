-- =============================================================================
-- Alerts inbox: every alert the app sends (your pick, outbid, won, trade offers, mentions,
-- waivers, the daily recap) is also kept here, so people without phone notifications still
-- see them behind the bell. Safe to re-run. Run after push.sql.
--
-- The server adds rows (service role, once per user and key, like push_claim); you read and
-- mark your own. Each person keeps their latest 100.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.inbox (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  key text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS inbox_user_idx ON public.inbox (user_id, id DESC);

ALTER TABLE public.inbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inbox_own ON public.inbox;
CREATE POLICY inbox_own ON public.inbox FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.inbox FROM anon, authenticated;
GRANT SELECT ON public.inbox TO authenticated;

CREATE OR REPLACE FUNCTION public.inbox_add(p_user_id uuid, p_kind text, p_key text, p_title text, p_body text, p_url text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  INSERT INTO public.inbox (user_id, kind, key, title, body, url)
  VALUES (p_user_id, p_kind, p_key, left(p_title, 140), left(COALESCE(p_body, ''), 400), CASE WHEN p_url LIKE '/%' THEN p_url END)
  ON CONFLICT (user_id, key) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN
    DELETE FROM public.inbox WHERE user_id = p_user_id AND id NOT IN (SELECT id FROM public.inbox WHERE user_id = p_user_id ORDER BY id DESC LIMIT 100);
  END IF;
  RETURN n = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.inbox_add(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_add(uuid, text, text, text, text, text) TO service_role;

-- mark one (p_id) or all (p_id NULL) of your alerts read
CREATE OR REPLACE FUNCTION public.inbox_mark_read(p_id bigint DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.inbox SET read_at = now()
  WHERE user_id = auth.uid() AND read_at IS NULL AND (p_id IS NULL OR id = p_id);
$$;
REVOKE ALL ON FUNCTION public.inbox_mark_read(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inbox_mark_read(bigint) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'inbox') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.inbox;
  END IF;
END $$;
