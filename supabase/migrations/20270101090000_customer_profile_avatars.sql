-- Private profile images; each customer can access only their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hostsuite-avatars', 'hostsuite-avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create policy "customers_read_own_hostsuite_avatar"
on storage.objects for select
to authenticated
using (bucket_id = 'hostsuite-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "customers_upload_own_hostsuite_avatar"
on storage.objects for insert
to authenticated
with check (bucket_id = 'hostsuite-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "customers_update_own_hostsuite_avatar"
on storage.objects for update
to authenticated
using (bucket_id = 'hostsuite-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'hostsuite-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "customers_delete_own_hostsuite_avatar"
on storage.objects for delete
to authenticated
using (bucket_id = 'hostsuite-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
