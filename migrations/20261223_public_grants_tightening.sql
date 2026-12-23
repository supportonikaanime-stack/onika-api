-- Remove unused anonymous grants and make private owner policies auth-only.
-- RLS already prevented anonymous access; this also reduces the exposed grant surface.

REVOKE ALL ON TABLE public.anime365_links FROM PUBLIC, anon, authenticated;

REVOKE ALL ON TABLE public.user_lists FROM anon;
DROP POLICY IF EXISTS "Own lists" ON public.user_lists;
CREATE POLICY "Authenticated users manage own lists"
  ON public.user_lists
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON TABLE public.user_inventory FROM anon;
DROP POLICY IF EXISTS "Users can view own inventory" ON public.user_inventory;
CREATE POLICY "Authenticated users view own inventory"
  ON public.user_inventory
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON TABLE public.user_banners FROM anon;

DROP POLICY IF EXISTS "Users can view own friends" ON public.friends;
CREATE POLICY "Authenticated users view own friends"
  ON public.friends
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = friend_id);

DROP POLICY IF EXISTS "Users can delete own relations" ON public.friends;
CREATE POLICY "Authenticated users delete own relations"
  ON public.friends
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = friend_id);

DROP POLICY IF EXISTS "Users can delete own comments" ON public.anime_comments;
CREATE POLICY "Authenticated users delete own comments"
  ON public.anime_comments
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
