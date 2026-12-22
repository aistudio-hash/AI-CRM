-- =============================================================================
-- Voice test for telecalling: its own storage bucket.
--
-- 20270605000100 kept the recordings in the resume bucket (career-resumes). In Supabase Storage that bucket accepts only application/pdf
-- (20261220010000), so on a deployment that stores files in Supabase Storage every voice recording would be refused by the storage itself.
-- On Cloudflare R2 a bucket name is only the first part of the object key, so nothing was refused there.
--
-- This gives voice recordings a private bucket of their own (audio/wav, at most 3 MB, the same limits the functions enforce) and makes it the
-- bucket of every voice test that has no sealed recording yet. A test that already has a recording keeps the bucket it was stored in
-- (each row records its own), so it can still be listened to. A reserved upload that was not finished is dropped: the candidate presses
-- "Send recording" again, which reserves a new one.
--
-- Nothing else changes: the functions read the bucket from the row, so they need no new version.
-- Safe to run twice. The code works before it is run (R2: unchanged; Supabase Storage: recordings are refused until it is run).
-- =============================================================================

-- Supabase storage is private; authorization and signing are done by the server's storage driver (as for career-resumes).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('career-voice', 'career-voice', false, 3145728, array['audio/wav'])
on conflict (id) do nothing;

alter table public.career_voice_tests alter column storage_bucket set default 'career-voice';

update public.career_voice_tests
   set storage_bucket = 'career-voice', upload_path = null, upload_size = null
 where storage_path is null and storage_bucket = 'career-resumes';

notify pgrst, 'reload schema';
