-- A browser session can no longer cancel a client's booking for the business (B-009, step A2; docs/BOOKING_CANCELLATION.md).
--
-- public.cancel_booking is open to authenticated because clients cancel their own bookings with it. Its access check also
-- let the business's owner, admins, managers, the branch's admin, the booking's master and the platform admin through:
-- a direct call from any of them cancelled a booking with no reason, and let a master cancel at all. The site and the app
-- now cancel for the business through POST /api/bookings/[id]/cancel (cancel_booking_by_business, 20261231160000).
--
-- Change (the body of 20261125150000 plus one check): a signed-in caller who is not the booking's own client gets
-- BOOKING_CHANGED (PT409, HTTP 409). The code is an old one on purpose: a dashboard tab opened before the new site
-- already turns it into «Запись изменилась. Обновите её перед повторной отменой.» and a reload brings the new page.
-- Unchanged: the client's own cancellation, also when the client works in the business; a stranger's BOOKING_FORBIDDEN;
-- a repeat on a cancelled booking; calls without a session (cancel_booking_by_business, the WhatsApp inbox, the server).
-- public.cancel_booking has the same signature, owner and grants.
--
-- ORDER: only after 20261231160000 is applied AND the new site is live. The site of before it calls this function from
-- the browser for the owner, so until the deploy its «Отменить» would always be refused. No app version calls it.
--
-- Locks: CREATE OR REPLACE FUNCTION only; no table is locked and no data is changed.
--
-- Rollback: re-run public.cancel_booking from 20261125150000_client_cancel_cutoff.sql.
begin;
set local lock_timeout = '5s';

do $$
begin
    if to_regprocedure('public.cancel_booking_by_business(uuid,uuid,uuid,text,text)') is null then
        raise exception 'Apply 20261231160000 and release the site that uses it first';
    end if;
end;
$$;

create or replace function public.cancel_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set lock_timeout = '5s'
as $$
declare
  v_booking public.bookings;
  v_actor uuid := auth.uid();
begin
  v_booking := public._assert_booking_transition_access(p_booking_id);
  if v_booking.status='cancelled' then return; end if;
  -- B-009: the business cancels with a reason, through cancel_booking_by_business.
  if v_actor is not null and v_booking.client_id is distinct from v_actor then
    raise exception using errcode='PT409',message='BOOKING_CHANGED';
  end if;
  if v_booking.status='paid' or v_booking.promotion_applied is not null
    or v_booking.subscription_applied is not null
    or exists(select 1 from public.staff_shift_items i where i.booking_id=p_booking_id) then
    raise exception using errcode='P0001',message='BOOKING_FINANCIAL_REVERSAL_REQUIRED';
  end if;
  if v_booking.status not in ('hold','confirmed') then
    raise exception using errcode='P0001',message='BOOKING_STATUS_NOT_CANCELLABLE';
  end if;
  -- R25-10: the client's own cancellation ends at the start of the visit.
  if v_actor is not null and v_booking.client_id = v_actor and v_booking.start_at <= now() then
    if not public.finance_can_manage_business(v_actor,v_booking.biz_id)
      and not public.has_branch_admin(v_booking.branch_id)
      and not public.is_super_admin()
      and not exists(select 1 from public.staff s where s.id=v_booking.staff_id
        and s.biz_id=v_booking.biz_id and s.user_id=v_actor and s.is_active) then
      raise exception using errcode='P0001',message='BOOKING_ALREADY_STARTED';
    end if;
  end if;
  update public.bookings set status='cancelled',expires_at=null where id=p_booking_id;
end;
$$;

commit;
