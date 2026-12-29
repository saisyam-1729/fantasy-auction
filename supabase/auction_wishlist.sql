-- =============================================================================
-- Auction wishlist: players you star in an auction room, so the room can tell you when one
-- is up next or on the block. Private: only you see your own list. Safe to re-run.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.auction_wishlist (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  room_player_id uuid NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, room_player_id)
);
CREATE INDEX IF NOT EXISTS auction_wishlist_room ON public.auction_wishlist (room_id, user_id);

ALTER TABLE public.auction_wishlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auction_wishlist_select_own ON public.auction_wishlist;
CREATE POLICY auction_wishlist_select_own ON public.auction_wishlist
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- only for a room you're in, and only a player of that room
DROP POLICY IF EXISTS auction_wishlist_insert_own ON public.auction_wishlist;
CREATE POLICY auction_wishlist_insert_own ON public.auction_wishlist
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public._is_room_member(room_id)
    AND EXISTS (SELECT 1 FROM public.room_players rp WHERE rp.id = room_player_id AND rp.room_id = auction_wishlist.room_id)
  );

DROP POLICY IF EXISTS auction_wishlist_delete_own ON public.auction_wishlist;
CREATE POLICY auction_wishlist_delete_own ON public.auction_wishlist
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.auction_wishlist FROM anon;
GRANT SELECT, INSERT, DELETE ON public.auction_wishlist TO authenticated;
