-- Salon cover photo (client redesign, docs/design/CLIENT_REDESIGN_PLAN.md «Обложка салона»): one wide photo
-- of the salon shown as the header of the salon page and of the catalog card. Owner decision of 8 December 2026.
--
-- One cover per business, not per branch: the catalog card, the salon page and the map pin are business
-- entities (a client picks the salon first, the branch later), and branches have no image today.
--
--   * businesses.cover_url: the public URL of the image in the new public `business-covers` bucket under
--     {biz_id}/. Only the server writes it (POST /api/dashboard/business-cover with the service role after
--     the owner check, the same rule as logo_url in 20261130090100), so it is always the storage public URL
--     (http only on a local stack). NULL = no cover; clients fall back to the logo or the monogram.
--   * anon and authenticated read it like logo_url (column-level SELECT, 20261117150000 / 20261117170000):
--     public salon data. Client sessions have no update policy or column privilege on businesses.
--   * storage: the bucket is public (anyone can open a cover by its URL), limited to 5 MB and JPEG/PNG/WebP
--     at the storage level as well. No permissive storage policy names it, so client sessions can neither
--     list nor write it; the restrictive policy keeps it that way even if a broad policy is ever added for
--     another bucket. The service role bypasses RLS and is the only writer.
--
-- Re-running changes nothing. Rollback: drop policy business_covers_server_only on storage.objects; delete
-- the bucket's objects and row (only after the files are no longer referenced); alter table
-- public.businesses drop column cover_url (the website and the API must be rolled back first, they select it).
begin;

set local lock_timeout = '5s';

alter table public.businesses add column if not exists cover_url text;

alter table public.businesses drop constraint if exists businesses_cover_url_format;
alter table public.businesses add constraint businesses_cover_url_format
    check (cover_url is null or (cover_url ~ '^https?://' and char_length(cover_url) <= 2048));

grant select (cover_url) on table public.businesses to anon, authenticated;

comment on column public.businesses.cover_url is
    'Public URL of the salon cover photo (business-covers bucket, {biz_id}/, 16:9 recommended, stored uncropped), written only by the server; NULL = no cover.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-covers', 'business-covers', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists business_covers_server_only on storage.objects;
create policy business_covers_server_only on storage.objects
    as restrictive
    for all
    to anon, authenticated
    using (bucket_id <> 'business-covers')
    with check (bucket_id <> 'business-covers');

commit;
