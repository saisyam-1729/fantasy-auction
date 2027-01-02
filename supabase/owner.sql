-- =============================================================================
-- Owner dashboard: who runs the site, the browser errors they should see, and one overview
-- call. Safe to re-run. Run after fantasy_points.sql and points_health.sql.
--
-- Owners are added by hand in the SQL editor (there is no way to become one from the app):
--   INSERT INTO public.app_admins (user_id) SELECT id FROM auth.users WHERE email = '...';
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.app_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_admins FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_app_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_admins WHERE user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_app_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_app_admin() TO authenticated;

-- Browser errors (from /api/log-error, service role). The latest 500 are kept.
CREATE TABLE IF NOT EXISTS public.app_errors (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  message text NOT NULL,
  path text NOT NULL DEFAULT '/',
  source text NOT NULL DEFAULT 'manual',
  stack text
);
ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_errors FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_error_add(p_message text, p_path text, p_source text, p_stack text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.app_errors (message, path, source, stack) VALUES (left(p_message, 500), left(COALESCE(p_path, '/'), 200), left(COALESCE(p_source, 'manual'), 20), left(p_stack, 4000));
  IF random() < 0.05 THEN
    DELETE FROM public.app_errors WHERE id <= (SELECT max(id) - 500 FROM public.app_errors);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.app_error_add(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_error_add(text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.owner_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_day date := public._points_day();
BEGIN
  IF NOT public.is_app_admin() THEN
    RAISE EXCEPTION 'Owners only';
  END IF;
  RETURN jsonb_build_object(
    'points_day', v_day,
    'sync', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'pool') FROM (
        SELECT jsonb_build_object('pool', l.pool, 'day', l.day, 'ran_at', l.ran_at, 'matched', l.matched, 'source_rows', l.source_rows,
                                  'unmatched', jsonb_array_length(l.unmatched), 'runs_today', (SELECT count(*) FROM public.points_sync_log t WHERE t.pool = l.pool AND t.day = v_day)) AS x
        FROM (SELECT DISTINCT ON (pool) * FROM public.points_sync_log ORDER BY pool, ran_at DESC) l
      ) s
    ), '[]'::jsonb),
    'users', jsonb_build_object(
      'total', (SELECT count(*) FROM auth.users),
      'this_week', (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '7 days'),
      'active_week', (SELECT count(*) FROM auth.users WHERE last_sign_in_at > now() - interval '7 days'),
      'recent', COALESCE((SELECT jsonb_agg(jsonb_build_object('username', COALESCE(u.raw_user_meta_data->>'username', split_part(u.email, '@', 1)), 'created_at', u.created_at) ORDER BY u.created_at DESC)
                          FROM (SELECT * FROM auth.users WHERE created_at > now() - interval '7 days' ORDER BY created_at DESC LIMIT 20) u), '[]'::jsonb)
    ),
    'auctions', COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.rooms GROUP BY status) a), '{}'::jsonb),
    'drafts', COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.draft_rooms GROUP BY status) d), '{}'::jsonb),
    'live_rooms', COALESCE((
      SELECT jsonb_agg(r ORDER BY r->>'updated_at' DESC) FROM (
        SELECT jsonb_build_object('kind', 'auction', 'id', id, 'name', room_name, 'status', status, 'event', player_inventory_type, 'players', current_players_count, 'updated_at', updated_at) r
        FROM public.rooms WHERE status NOT IN ('WAITING', 'COMPLETED') OR updated_at > now() - interval '1 day'
        UNION ALL
        SELECT jsonb_build_object('kind', 'draft', 'id', id, 'name', name, 'status', status, 'event', pool, 'players', (SELECT count(*) FROM public.draft_members m WHERE m.draft_id = d.id), 'updated_at', created_at)
        FROM public.draft_rooms d WHERE status = 'DRAFTING'
        LIMIT 30
      ) q
    ), '[]'::jsonb),
    'errors', jsonb_build_object(
      'day', (SELECT count(*) FROM public.app_errors WHERE at > now() - interval '1 day'),
      'recent', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', at, 'message', message, 'path', path, 'source', source) ORDER BY id DESC)
                          FROM (SELECT * FROM public.app_errors ORDER BY id DESC LIMIT 25) e), '[]'::jsonb)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.owner_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_overview() TO authenticated;
