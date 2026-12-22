-- One-time setup for the Documents page: a private place to keep files
-- (insurance cards, school forms, the car registration).
-- Paste into the Supabase SQL Editor and Run. Needs setup-finance.sql first.

-- A private "bucket" (Supabase's word for a folder of files). Private means
-- no file has a public web address; the app asks for a short-lived link
-- each time someone opens one. Files are limited to 20 MB each.
insert into storage.buckets (id, name, public, file_size_limit)
  values ('documents', 'documents', false, 20971520)
  on conflict (id) do nothing;

-- Only the family's logins can see, add, replace or delete files in it.
create policy "Family can read documents"
  on storage.objects for select to authenticated
  using (bucket_id = 'documents' and exists (select 1 from public.members where user_id = (select auth.uid())));
create policy "Family can add documents"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and exists (select 1 from public.members where user_id = (select auth.uid())));
create policy "Family can replace documents"
  on storage.objects for update to authenticated
  using (bucket_id = 'documents' and exists (select 1 from public.members where user_id = (select auth.uid())))
  with check (bucket_id = 'documents' and exists (select 1 from public.members where user_id = (select auth.uid())));
create policy "Family can delete documents"
  on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and exists (select 1 from public.members where user_id = (select auth.uid())));
