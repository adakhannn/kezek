-- An inactive profile that was anonymised has NO name instead of the word «Anonymized» (B-038).
--
-- The account stays alive: its owner may sign in again after years. The stored word then looked like a name: the forms
-- did not ask for one, a new booking was made for «Anonymized», and the salon saw «Удалённый клиент» next to the
-- e-mail and phone of a living person. An empty name is asked for again.
--
-- Bookings and cards of really deleted people keep their marker: they have no account and no contacts.
-- Signature and grants kept. Rollback: the body from 20261110132000_privileged_maintenance_acl.sql.
begin;
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.anonymize_inactive_profiles_pii(p_inactive_days integer DEFAULT 1095)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_updated_count integer;
    v_cutoff timestamptz;
begin
    v_cutoff := timezone('utc'::text, now()) - (p_inactive_days || ' days')::interval;

    with inactive as (
        select p.id
        from public.profiles p
        join auth.users u on u.id = p.id
        where (p.full_name is not null or p.phone is not null)
          -- Account age and the latest successful sign-in are both activity.
          and u.created_at < v_cutoff
          and coalesce(u.last_sign_in_at, u.created_at) < v_cutoff
          -- Operational accounts remain identifiable while they hold access.
          and not exists (
              select 1
              from public.staff s
              where s.user_id = p.id
          )
          and not exists (
              select 1
              from public.businesses b
              where b.owner_id = p.id
          )
          and not exists (
              select 1
              from public.user_roles ur
              where ur.user_id = p.id
          )
          and not exists (
              select 1
              from public.user_global_roles ugr
              where ugr.user_id = p.id
          )
          and not exists (
              select 1
              from public.bookings b
              where b.client_id = p.id
                and b.start_at >= v_cutoff
          )
    )
    update public.profiles
    set full_name = null,
        phone = null
    from inactive
    where profiles.id = inactive.id;

    get diagnostics v_updated_count = row_count;
    return v_updated_count;
end;
$function$;

update public.profiles set full_name = null where full_name = 'Anonymized';

commit;
