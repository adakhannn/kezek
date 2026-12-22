-- The guest's booking page names the salon (outside review of 23 December 2026, docs/BUGS.md B-040): a person who booked
-- without an account has only this page, and it said neither where to come nor whom to call. Added is only what the
-- salon's public page shows anyway: the salon, the branch with its address and point, their phones and the price of each
-- service. Nothing about the client, as before. A new last column, so the result type changes and the function is
-- recreated with the same owner and grants.
begin;

set local lock_timeout = '5s';

drop function public.booking_receipt_public(uuid);

create function public.booking_receipt_public(p_id uuid)
 returns table(id uuid, status public.booking_status, start_at timestamp with time zone, end_at timestamp with time zone, staff_name text, services jsonb, tz text, salon jsonb)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select b.id, b.status, b.start_at, b.end_at, st.full_name,
    case when exists(select 1 from public.booking_services bs where bs.booking_id=b.id)
      then (select jsonb_agg(jsonb_build_object(
        'name_ru',s.name_ru,'name_ky',s.name_ky,'name_en',s.name_en,
        'duration_min',bs.duration_min,'price_from',s.price_from,'price_to',s.price_to) order by bs.order_index,bs.service_id)
        from public.booking_services bs join public.services s on s.id=bs.service_id
        where bs.booking_id=b.id)
      else jsonb_build_array(jsonb_build_object(
        'name_ru',primary_service.name_ru,'name_ky',primary_service.name_ky,
        'name_en',primary_service.name_en,'duration_min',primary_service.duration_min,
        'price_from',primary_service.price_from,'price_to',primary_service.price_to))
    end,
    coalesce(nullif(btrim(biz.tz),''),'Asia/Bishkek'),
    jsonb_build_object(
      'name',biz.name,
      -- The page of a salon that is not approved does not open: no link to it.
      'slug',case when biz.is_approved then biz.slug end,
      'phones',biz.phones,'contact_phone',biz.contact_phone,'contact_whatsapp',biz.contact_whatsapp,
      'branch',case when br.id is not null then jsonb_build_object(
        'name',br.name,'address',br.address,'lat',br.lat,'lon',br.lon,
        'contact_phone',br.contact_phone,'contact_whatsapp',br.contact_whatsapp,
        'inherit_business_contacts',br.inherit_business_contacts) end)
  from public.bookings b
  join public.staff st on st.id=b.staff_id
  join public.services primary_service on primary_service.id=b.service_id
  join public.businesses biz on biz.id=b.biz_id
  left join public.branches br on br.id=b.branch_id
  where b.id=p_id;
$function$;

alter function public.booking_receipt_public(uuid) owner to postgres;
revoke all on function public.booking_receipt_public(uuid) from public;
grant execute on function public.booking_receipt_public(uuid) to anon, authenticated, service_role;

commit;
