-- =============================================================================
-- Player photos for draft pools. Safe to re-run.
-- Run after draft.sql.
--
-- player_inventory (auction lists) already has image_url. Draft pools get the
-- same column, filled by `node scripts/fetch-player-images.cjs --set <POOL> --apply`
-- with photos stored in public/players (freely licensed Wikipedia / Commons only,
-- credited on /credits).
-- =============================================================================
ALTER TABLE public.draft_pool_players ADD COLUMN IF NOT EXISTS image_url text;
