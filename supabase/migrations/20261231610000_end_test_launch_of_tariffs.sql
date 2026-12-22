-- The tariffs were switched on in production on 2 December 2026 to test billing, with test details of the seller
-- (offer_version 'draft-test-1'), and stayed on. On 21 December the owner decided that Kezek is free for every business
-- until there is a legal entity (docs/AUDIT_2026-12-21.md, P1), so /pricing showed prices nobody may charge and the first
-- trials would end on 25 December. This is the documented rollback of a launch (docs/OPERATIONS.md, «Откат запуска»).
-- The trials of that launch are removed as well: a subscription that is already there gets no new trial, and at the real
-- launch every business must get its full 90 days. A paid test subscription, invoices, payments and the log stay.
-- Does nothing on a database without that test launch (local, CI) and after the real one (another offer_version).
begin;

set local lock_timeout = '5s';

do $$
declare
    v_launched_at timestamptz;
    v_trials integer;
begin
    select s.launched_at into v_launched_at
      from public.billing_settings s
     where s.launched_at is not null and s.offer_version = 'draft-test-1'
       for update;
    if not found then
        return;
    end if;
    delete from public.business_subscriptions where status = 'trialing';
    get diagnostics v_trials = row_count;
    update public.billing_settings set launched_at = null, updated_at = now() where offer_version = 'draft-test-1';
    perform private.billing_event(null, null, 'billing.launch_rolled_back', jsonb_build_object(
        'launched_at', v_launched_at, 'offer_version', 'draft-test-1', 'trials_removed', v_trials));
end;
$$;

commit;
