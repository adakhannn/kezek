-- Salon onboarding, package 3 («витрина и первая запись»): the owner describes the salon and adds one
-- photo or logo. Both are shown on /b/{slug}, in the catalog cards and in the app.
--
--   * description: plain text, at most 500 characters (the settings form trims it; empty is NULL);
--   * logo_url: the public URL of the image in the existing public `avatars` bucket under
--     business-logos/{biz_id}/. Only the server writes it (POST /api/dashboard/business-logo with the
--     service role after the owner check; storage writes from clients are closed since
--     20261119010000), so the URL is always the storage public URL (http only on a local stack).
--
-- businesses is granted to anon and authenticated at table level in the baseline, so the new columns
-- are readable wherever the row is (approved businesses for visitors); client sessions have no update
-- policy on businesses (20261117200000), so only the service role changes them. Re-running changes
-- nothing.
begin;

set local lock_timeout = '5s';

alter table public.businesses add column if not exists description text;
alter table public.businesses add column if not exists logo_url text;

alter table public.businesses drop constraint if exists businesses_description_length;
alter table public.businesses add constraint businesses_description_length
    check (description is null or char_length(description) <= 500);

alter table public.businesses drop constraint if exists businesses_logo_url_format;
alter table public.businesses add constraint businesses_logo_url_format
    check (logo_url is null or (logo_url ~ '^https?://' and char_length(logo_url) <= 2048));

comment on column public.businesses.description is 'Salon description shown to clients (package 3): plain text, at most 500 characters.';
comment on column public.businesses.logo_url is 'Public URL of the salon photo or logo (avatars bucket, business-logos/{biz_id}/), written only by the server.';

commit;
