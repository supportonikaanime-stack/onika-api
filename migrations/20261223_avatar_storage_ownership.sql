-- Restrict avatar uploads and overwrites to the authenticated user's own UID-prefixed files.
-- Existing avatar paths were audited: all 6 objects use the current "<uuid>_<timestamp>.jpg" format.

DROP POLICY IF EXISTS "Users can upload their own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own avatar" ON storage.objects;

CREATE POLICY "Users can upload only their own avatar"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND pg_catalog.left(name, 37) = auth.uid()::text || '_'
    AND pg_catalog.position('/' IN name) = 0
  );

CREATE POLICY "Users can update only their own avatar"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND pg_catalog.left(name, 37) = auth.uid()::text || '_'
    AND pg_catalog.position('/' IN name) = 0
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND pg_catalog.left(name, 37) = auth.uid()::text || '_'
    AND pg_catalog.position('/' IN name) = 0
  );

UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg']::text[]
WHERE id = 'avatars';
