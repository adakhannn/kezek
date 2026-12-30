-- What a page knows about the signed-in person, in one question instead of six (docs/BUGS.md W-006).
--
-- The header of every page asked six questions about the person who opened it: whether they are a platform admin, a master, an owner or an
-- administrator, and what their profile says. The home page asked four more at the same moment: the side they have chosen, their nearest visit,
-- their place in a live queue, their favorites. After a quiet while each question takes a connection of its own, and each connection reads the
-- descriptions and the policies of the tables anew (B-105): on the live site a signed-in person waited 0.6-2.8 s for that before the page began.
--
-- Two functions answer about the caller and about nobody else: they take no argument, the person is the one whom the token names. The policies of
-- the tables do not work inside a security definer function, so every question here names the person itself, and a person whose access has been
-- taken away gets nothing, as from the tables (kezek_lifecycle_access).
--
-- ORDER: before the site that asks them. They change nothing for the site that does not.
-- Rollback: the former site first, then drop function public.viewer_account(), public.viewer_home().
begin;
set local lock_timeout = '3s';

-- The header of every page, GET /api/me/roles, and which cabinet opens after a sign-in: the browser asked up to six questions for that, one
-- after another. In plpgsql: the plan is kept for the connection (B-104).
create function public.viewer_account() returns jsonb
    language plpgsql stable security definer
    set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_user constant uuid := auth.uid();
begin
    if v_user is null or not public.user_lifecycle_access_allowed() then return null; end if;
    return (select jsonb_build_object(
        'user_id', v_user,
        'super_admin', public.is_super_admin(),
        -- Owns a business or is its co-owner.
        'owner', exists (select 1 from public.businesses b where b.owner_id = v_user)
              or exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id
                          where u.user_id = v_user and u.biz_id is not null and r.key = 'owner'),
        'staff_card', exists (select 1 from public.staff s where s.user_id = v_user and s.is_active),
        'staff_role', exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_user and r.key = 'staff'),
        'administrator', exists (select 1 from public.branch_admins a where a.user_id = v_user),
        'full_name', p.full_name,
        'telegram', coalesce(p.telegram_id is not null and p.telegram_verified, false),
        'audience', p.audience)
      from (select v_user as id) me left join public.profiles p on p.id = me.id);
end;
$function$;

-- The home page: what hangs first («Вы записаны», the place in a live queue) and which places come first in the list.
create function public.viewer_home() returns jsonb
    language plpgsql stable security definer
    set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_user constant uuid := auth.uid();
begin
    if v_user is null or not public.user_lifecycle_access_allowed() then return null; end if;
    return jsonb_build_object(
        'user_id', v_user,
        'favorites', public.favorite_branch_ids(v_user),
        'queue', public.walk_in_client_entries(v_user),
        -- The time of a place in a live queue is only an estimate, so its booking is not «the nearest visit».
        'visit', (select jsonb_build_object('id', b.id, 'status', b.status, 'start_at', b.start_at, 'place', z.name, 'tz', z.tz, 'master', s.full_name,
                      'address', r.address, 'lat', r.lat, 'lon', r.lon,
                      -- «Закрыть и решить позже»: only a confirmed visit that has not begun waits for the decision of the salon.
                      'day_closed', b.status = 'confirmed' and b.start_at > now() and public.booking_day_closed(b.id))
                    from (select c.id, c.status, c.start_at, c.biz_id, c.branch_id, c.staff_id from public.bookings c
                           where c.client_id = v_user and c.status in ('hold', 'confirmed') and c.end_at >= now() and c.source is distinct from 'walk_in'
                           order by c.start_at, c.id limit 1) b
                    left join public.staff s on s.id = b.staff_id
                    left join public.branches r on r.id = b.branch_id
                    left join public.businesses z on z.id = b.biz_id));
end;
$function$;

revoke all on function public.viewer_account(), public.viewer_home() from public, anon;
grant execute on function public.viewer_account(), public.viewer_home() to authenticated;

commit;
