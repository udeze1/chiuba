-- Profile & Settings Production Pass — avatar storage.
--
-- profiles.profile_image_url already existed, provisioned but never wired
-- to any route or storage bucket (confirmed live before this migration: the
-- column exists, nothing in the backend ever read or wrote it, and no
-- "avatars" bucket existed alongside the two that do, "statements" and
-- "ticket-attachments"). This migration only provisions the bucket; the
-- column itself needs no change.
--
-- Public (unlike "statements"/"ticket-attachments", which are private and
-- entirely server-mediated via signed URLs): avatars are not sensitive
-- financial/PII documents, and the app needs to render many of them at once
-- cheaply across group member lists, invitations, etc. — a stable public URL
-- per file avoids fetching a fresh signed URL per avatar per list render.
-- Upload still goes through a server-issued signed *upload* URL scoped to
-- the requesting user's own folder (backend/src/routes/auth.ts's
-- /auth/avatar-upload-url), so a client can only ever write its own avatar,
-- never someone else's — matching the ownership-scoped-path convention
-- already used for ticket-attachments (tickets/{userId}/...).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 3000000, ARRAY['image/png', 'image/jpeg', 'image/jpg'])
ON CONFLICT (id) DO NOTHING;

-- Defense-in-depth even though uploads are server-mediated (the backend
-- authenticates via service_role, which bypasses RLS regardless) — matches
-- this migration series' established pattern of adding RLS as a second,
-- independent layer rather than relying solely on server-side discipline.
DROP POLICY IF EXISTS avatars_public_read ON storage.objects;
CREATE POLICY avatars_public_read ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS avatars_owner_write ON storage.objects;
CREATE POLICY avatars_owner_write ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS avatars_owner_delete ON storage.objects;
CREATE POLICY avatars_owner_delete ON storage.objects FOR DELETE
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
