CREATE INDEX IF NOT EXISTS idx_anime_comments_user_id
    ON public.anime_comments (user_id);
CREATE INDEX IF NOT EXISTS idx_friends_friend_id
    ON public.friends (friend_id);
CREATE INDEX IF NOT EXISTS idx_user_banners_banner_id
    ON public.user_banners (banner_id);

-- uniq_user_item is the unique constraint's backing index; this second
-- identical index is redundant and is not referenced by a constraint.
DROP INDEX IF EXISTS public.unique_user_inventory_item;

ALTER POLICY "Authenticated users can create own comments"
    ON public.anime_comments
    WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "Authenticated users delete own comments"
    ON public.anime_comments
    USING ((select auth.uid()) = user_id);
ALTER POLICY "Authenticated users delete own relations"
    ON public.friends
    USING (((select auth.uid()) = user_id) OR ((select auth.uid()) = friend_id));
ALTER POLICY "Authenticated users view own friends"
    ON public.friends
    USING (((select auth.uid()) = user_id) OR ((select auth.uid()) = friend_id));
ALTER POLICY "Authenticated users view own inventory"
    ON public.user_inventory
    USING ((select auth.uid()) = user_id);
ALTER POLICY "Authenticated users manage own lists"
    ON public.user_lists
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);
