// Disposable Docker PostgreSQL only (synthetic finance fixture, lib/finance-transaction-fixture.mjs); no Supabase
// connection or credentials.
// node scripts/test-visit-packages-db.mjs
//
// Visit packages fix pack (owner «Да, исправляй», 11 Dec 2026), 20261227090000 + 20261227090100:
//   - D1: a sold package keeps its terms (service, branches, discount, kind, name) - plan edits and switching the
//     plan off do not touch it; the rows sold before are backfilled from their plan;
//   - H1: a multi-service booking - the package covers its service's line only, the other services are priced as
//     usual; the line's prepaid part, cash, master share and the close agree;
//   - M4: a card is priced on the typed amount, never above it; a card giving nothing uses no visit; the best card wins;
//   - M1: a lost benefit returns the line to the price before it, not to the prepaid visit value;
//   - M5: a package sold after the visit (or after its line was saved) does not debit it;
//   - M2: after a wrong debit is reverted, a re-save takes the right package;
//   - plan terms CHECK, the sale RPC (client of the business, branch, expected price, idempotency, N days),
//     the revert of a use whose booking was deleted, cancel / refund in the reports (D2);
//   - every business refusal is P0001/P0002/22023/PT409, never 40001/40P01.
// The review fixes (20261227090200): S1 "sold after the visit" by the line's created_at only; S3 the sale's default
// branch; S5 no cancel while a visit on the package is pending in an open shift; S6 no automatic re-debit after a
// revert, only from the package chosen on the line; S7 clients do not read the audit columns; S8 a legacy card plan
// can be renamed and switched off; N5 one visit covers one line; N6 a promotion on the uncovered services; N8 an
// expired package refunds 0; S4 a use of a cancelled package is marked in the report.
// A sold package keeps the name of the client's card (20261231770000); every way to a name: scripts/sql/probe-sold-package-name.sql.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, asActor, migrationPart } from './lib/finance-transaction-fixture.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, assertLiveFunctions, installLiveFunction } from './lib/live-schema.cjs';

const container = `kezek-visit-packages-test-${randomUUID()}`;
function docker(args, input = '', { both = false } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawn('docker', args, { windowsHide: true }); let out = '', err = '';
        p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', reject);
        p.on('close', (code) => (code === 0 ? resolve((both ? out + err : out).trim()) : reject(new Error(err || out || `exit ${code}`))));
        p.stdin.end(input);
    });
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// VERBOSITY verbose: an error shows its SQLSTATE ("ERROR:  PT409: ...").
const sql = (text) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-At'], text);
const last = (text) => text.split(/\r?\n/).pop();
const lit = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const uid = (n) => `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let n = 100;
const next = () => uid(++n);
const q = (v) => (v === null || v === undefined ? 'null' : `'${v}'`);

const client = async () => { const id = next(); await sql(`insert into auth.users values('${id}')`); return id; };
const booking = async ({ client: c, staff = ids.staff, branch = ids.branch, service = ids.service, start, status = 'confirmed', extra = [] }) => {
    const id = next();
    await sql(`insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at,status)
        values('${id}','${ids.biz}','${branch}','${staff}','${service}',${q(c)},'${start}','${start}','${status}');
        ${extra.length ? `insert into booking_services(booking_id,service_id,order_index) values ${[service, ...extra].map((s, i) => `('${id}','${s}',${i})`).join(',')};` : ''}`);
    return id;
};
const plan = async ({ price = null, type = 'percent', value = 10, service = null, branches = null, visits = 5, days = 30, active = true, name = 'Plan' }) => {
    const id = next();
    await sql(`insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value,price,service_id,branch_ids,is_active)
        values('${id}','${ids.biz}','${name}',${visits},${days},'${type}',${value},${price ?? 'null'},${q(service)},${branches ? `'{${branches.join(',')}}'` : 'null'},${active})`);
    return id;
};
// A package as the sale writes it (the BEFORE INSERT trigger snapshots the plan's terms).
const pack = async ({ client: c, plan: p, remaining = 5, until = '2100-01-01', purchased = '2026-01-01 00:00+06', price = null, total = remaining }) => {
    const id = next();
    await sql(`insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,purchased_at,sale_price,payment_method,visits_total,branch_id)
        values('${id}','${c}','${p}',${remaining},'${until}','${purchased}',${price ?? 'null'},${price ? `'cash'` : 'null'},${total},'${ids.branch}')`);
    return id;
};
const settle = (b) => sql(`set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${b}','paid');`);
const sub = async (b) => JSON.parse(await sql(`select coalesce(subscription_applied::text,'null') from bookings where id='${b}'`));
const remaining = (p) => sql(`select remaining_visits from client_visit_packages where id='${p}'`).then(Number);
const lookup = (b) => sql(`set request.jwt.claim.role='service_role'; select coalesce(get_applicable_visit_package_for_booking('${b}')::text,'none');`).then(last);

// A master with an open shift on a past day: the lines of one scenario do not mix with another's.
const newShift = async (date) => {
    const staff = next(), shift = next();
    await sql(`insert into staff(id,biz_id,branch_id,user_id,full_name) values('${staff}','${ids.biz}','${ids.branch}',null,'Master ${staff.slice(-4)}');
        insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${shift}','${staff}','${ids.biz}','${ids.branch}','${date}','${date} 09:00+06');`);
    return { staff, shift, date };
};
const rev = (shift) => sql(`select ledger_revision from staff_shifts where id='${shift}'`).then(Number);
const save = async (s, items) => JSON.parse(last(await sql(`${asActor()} select save_staff_shift_command('${s.staff}','${ids.biz}','${s.date}',${lit(items)},'${ids.owner}',false,${await rev(s.shift)},'${s.shift}');`)));
const line = (itemId) => sql(`select service_amount::numeric(12,2)||','||coalesce(benefit_price::numeric(12,2)::text,'null')||','||discount_amount::numeric(12,2)||','||package_amount::numeric(12,2)||','||payment_method from staff_shift_items where id='${itemId}'`);
const close = async (s, actor = ids.owner) => {
    const snap = JSON.parse(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${s.staff}','${s.shift}');`));
    const t = JSON.parse(await sql(`select row_to_json(x) from (select total_amount,consumables_amount,discount_amount,master_share,salon_share from staff_shifts where id='${s.shift}') x`));
    return sql(`${asActor()} select close_staff_shift_command('${s.shift}',${q(actor)},${await rev(s.shift)},${lit(snap.staff)},${lit({ totalAmount: t.total_amount, totalConsumables: t.consumables_amount, totalDiscount: t.discount_amount, normalizedPercentMaster: 60, normalizedPercentSalon: 40, finalMasterShare: t.master_share, finalSalonShare: t.salon_share, hoursWorked: null, hourlyRate: null, guaranteedAmount: 0, topupAmount: 0, closedAt: `${s.date}T18:00:00+06:00` })});`);
};
const shiftRow = (s) => sql(`select total_amount::numeric(12,2)||','||discount_amount::numeric(12,2)||','||master_share from staff_shifts where id='${s.shift}'`);

let created = false;
try {
    await docker(['info', '--format', '{{.ServerVersion}}']);
    await docker(['run', '--detach', '--rm', '--network', 'none', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]); created = true;
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
        try {
            const logs = await docker(['logs', container], '', { both: true });
            if (logs.includes('PostgreSQL init process complete')) { await sql('select 1'); ready = true; }
        } catch { /* not up yet */ }
        if (!ready) await delay(500);
    }
    assert.ok(ready, 'PostgreSQL failed to start');
    await setupFinanceFixture(sql);
    // What the client's card is made of: the sale asks it for the name (20261231770000).
    await sql(`alter table auth.users add column phone text, add column phone_confirmed_at timestamptz, add column deleted_at timestamptz;
        alter table profiles add column phone text; alter table staff add column phone text;
        alter table bookings add column client_name text, add column client_phone text;
        create table business_clients(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses, client_id uuid references auth.users,
            phone_e164 text, created_at timestamptz not null default now(), anonymized_at timestamptz, merged_into_id uuid, imported_name text, imported_at timestamptz);`);
    for (const name of ['public.normalize_booking_phone(text)', 'private.client_card_rows(uuid,uuid,text)', 'private.account_name_in_business(uuid,uuid)']) {
        await installLiveFunction(sql, name);
    }
    const COLOR = next(), RANGE = next(), FREE = next(), BRANCH2 = next(), FOREIGN_BRANCH = ids.otherBranch;
    await sql(`insert into services values('${COLOR}','${ids.biz}',5000,5000),('${RANGE}','${ids.biz}',1000,3000),('${FREE}','${ids.biz}',0,0);
        insert into branches(id,biz_id,name) values('${BRANCH2}','${ids.biz}','A2');
        -- The fixture's own booking and packages stay out of these scenarios.
        update bookings set status='cancelled' where id='${ids.booking}';`);
    console.log('PASS fixture with the visit packages fix pack');

    // ---------------------------------------------------------------- no 40001 refusals (docs/FINANCE_RULES.md)
    for (const name of ['20261227090000_visit_package_terms.sql', '20261227090100_visit_package_cancel_and_reports.sql', '20261227090200_visit_package_review_fixes.sql']) {
        const text = await fs.readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
        assert.doesNotMatch(text, /errcode\s*=\s*'40(001|P01)'/, name);
    }
    console.log('PASS business refusals never use 40001/40P01');

    // ---------------------------------------------------------------- D1 snapshot, plan edits, deactivation, backfill
    {
        const c = await client();
        const p = await plan({ type: 'percent', value: 20, service: ids.service, branches: [ids.branch], name: 'Card 20' });
        const k = await pack({ client: c, plan: p, remaining: 3 });
        assert.equal(await sql(`select kind||','||discount_type||','||discount_value||','||service_id||','||array_to_string(branch_ids,',')||','||plan_name_ru from client_visit_packages where id='${k}'`),
            `discount_card,percent,20.00,${ids.service},${ids.branch},Card 20`);
        // The owner edits the plan after the sale and switches it off: the sold card keeps 20% on the haircut in A.
        await sql(`update visit_package_plans set discount_value=5,service_id='${COLOR}',branch_ids='{${BRANCH2}}',is_active=false,name_ru='Renamed' where id='${p}'`);
        const b = await booking({ client: c, start: '2026-10-05 10:00+06' });
        await settle(b);
        const s = await sub(b);
        assert.deepEqual([s.kind, s.final_amount, s.discount_amount, s.plan_name_ru, s.remaining_after], ['discount_card', 800, 200, 'Card 20', 2]);
        // A prepaid package of a switched-off plan is still honoured.
        const pp = await plan({ price: 4000, visits: 5, service: ids.service, active: true });
        const kp = await pack({ client: c, plan: pp, price: 4000, remaining: 5 });
        await sql(`update visit_package_plans set is_active=false,price=9999 where id='${pp}'`);
        const b2 = await booking({ client: c, start: '2026-10-06 10:00+06' });
        await settle(b2);
        assert.deepEqual([(await sub(b2)).kind, (await sub(b2)).final_amount, (await sub(b2)).package_amount], ['prepaid', 800, 800]);
        assert.equal(await remaining(kp), 4);
        // Backfill: a row sold before the migration (no snapshot) takes its plan's terms as they are now.
        const text = (await fs.readFile(new URL('../supabase/migrations/20261227090000_visit_package_terms.sql', import.meta.url), 'utf8')).replace(/\r/g, '');
        const backfill = text.slice(text.indexOf('update public.client_visit_packages cvp'), text.indexOf('alter table public.client_visit_packages alter column kind set not null;'));
        const out = await sql(`begin;
            alter table client_visit_packages disable trigger client_visit_packages_snapshot_terms;
            alter table client_visit_packages alter column kind drop not null, alter column discount_type drop not null,
                alter column discount_value drop not null, alter column plan_name_ru drop not null;
            insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,sale_price,payment_method,visits_total)
                values('${uid(9001)}','${c}','${pp}',2,'2100-01-01',4000,'cash',5),('${uid(9002)}','${c}','${p}',2,'2100-01-01',null,null,2);
            ${backfill}
            select string_agg(kind||'/'||discount_value||'/'||coalesce(service_id::text,'-')||'/'||plan_name_ru, ';' order by id) from client_visit_packages where id in ('${uid(9001)}','${uid(9002)}');
            rollback;`);
        assert.equal(last(out), `prepaid/10.00/${ids.service}/Plan;discount_card/5.00/${COLOR}/Renamed`);
    }
    console.log('PASS D1 a sold package keeps its terms: plan edits and switching off do not touch it; old rows backfilled');

    // ---------------------------------------------------------------- 8 plan terms CHECK, best card, N days in the sale
    {
        await assert.rejects(plan({ type: 'percent', value: 0 }), /visit_package_plans_card_discount_check/);
        await assert.rejects(plan({ type: 'percent', value: 0.5 }), /visit_package_plans_card_discount_check/);
        await assert.rejects(plan({ type: 'percent', value: 101 }), /visit_package_plans_(card_discount|percent)_check/);
        await assert.rejects(plan({ type: 'fixed_price', value: 0 }), /visit_package_plans_card_discount_check/);
        await plan({ price: 1000, type: 'percent', value: 0 }); // a prepaid plan ignores the discount
        const c = await client();
        const k10 = await pack({ client: c, plan: await plan({ value: 10 }), until: '2030-01-01' });
        const k30 = await pack({ client: c, plan: await plan({ value: 30 }), until: '2099-01-01' });
        const b = await booking({ client: c, start: '2026-10-07 10:00+06' });
        await settle(b);
        assert.equal((await sub(b)).client_visit_package_id, k30, 'the card giving the most, not the earliest expiry');
        assert.equal(await remaining(k10), 5);
    }
    console.log('PASS plan terms: a card needs a discount (percent 1..100, price > 0); the best card wins');

    // ---------------------------------------------------------------- H1 multi-service, prepaid: line, cash, close
    {
        const c = await client();
        const p = await plan({ price: 4000, visits: 5, service: ids.service, name: 'Haircuts 5' });
        const k = await pack({ client: c, plan: p, price: 4000 });
        const s = await newShift('2026-10-20');
        const b = await booking({ client: c, staff: s.staff, start: '2026-10-20 10:00+06', extra: [COLOR] });
        const item = next();
        // The master types the usual price of both services; the haircut is paid from the package.
        await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'Haircut + colour', serviceAmount: 6000, consumablesAmount: 0, paymentMethod: 'cash' }]);
        // Previewed: 800 (visit) + 5000 (colour) = 5800, cash for the colour, 800 the package part, no discount.
        assert.equal(await line(item), '5800.00,5800.00,0.00,800.00,cash');
        assert.equal(await sql(`select status from bookings where id='${b}'`), 'confirmed');
        // Master 60% of 5800.
        assert.equal(await shiftRow(s), '5800.00,0.00,3480');
        await close(s);
        const st = await sub(b);
        assert.deepEqual([st.final_amount, st.package_amount, st.uncovered_amount, st.covered_amount, st.prepaid], [5800, 800, 5000, 1000, true]);
        assert.equal(await remaining(k), 4);
        // Cash report: 5000 cash, 800 paid from the package, one package visit.
        const cash = JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','2026-10-20',null);`));
        const a = cash.branches.find((x) => x.branchId === ids.branch);
        assert.deepEqual([a.cash, a.packageAmount, a.packageVisits], [5000, 800, 1]);
        // A single-service booking is wholly the package: method "package", amount the visit.
        const s2 = await newShift('2026-10-21');
        const b2 = await booking({ client: c, staff: s2.staff, start: '2026-10-21 10:00+06' });
        const item2 = next();
        await save(s2, [{ clientId: item2, bookingId: b2, clientName: 'C', serviceName: 'Haircut', serviceAmount: 1000, consumablesAmount: 0, paymentMethod: 'cash' }]);
        assert.equal(await line(item2), '800.00,800.00,0.00,800.00,package');
        await close(s2);
    }
    console.log('PASS H1 prepaid on a multi-service booking: the other services are paid as usual; line, cash and close agree');

    // ---------------------------------------------------------------- H1/M4 card on a multi-service booking, typed base
    {
        const c = await client();
        await pack({ client: c, plan: await plan({ value: 10, service: ids.service }) });
        const s = await newShift('2026-10-22');
        const b = await booking({ client: c, staff: s.staff, start: '2026-10-22 10:00+06', extra: [COLOR] });
        const item = next();
        await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'Two', serviceAmount: 6000, consumablesAmount: 0, paymentMethod: 'card' }]);
        // 10% off the haircut only: 6000 - 100.
        assert.equal(await line(item), '5900.00,5900.00,100.00,0.00,card');
        await close(s);
        assert.equal((await sub(b)).final_amount, 5900);

        // M4: the typed amount is the base: a 1000-3000 range typed 3000 with 10% -> 2700 (not 1800 from the midpoint).
        const c2 = await client();
        await pack({ client: c2, plan: await plan({ value: 10 }) });
        const s2 = await newShift('2026-10-23');
        const b2 = await booking({ client: c2, staff: s2.staff, service: RANGE, start: '2026-10-23 10:00+06' });
        const i2 = next();
        await save(s2, [{ clientId: i2, bookingId: b2, clientName: 'C', serviceName: 'Range', serviceAmount: 3000, consumablesAmount: 0 }]);
        assert.equal(await line(i2), '2700.00,2700.00,300.00,0.00,cash');
        await close(s2);

        // A fixed price card at 1500 with a typed 1000 gives nothing: no visit is used, the line stays 1000.
        const c3 = await client();
        const k3 = await pack({ client: c3, plan: await plan({ type: 'fixed_price', value: 1500 }) });
        const s3 = await newShift('2026-10-24');
        const b3 = await booking({ client: c3, staff: s3.staff, start: '2026-10-24 10:00+06' });
        const i3 = next();
        await save(s3, [{ clientId: i3, bookingId: b3, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 }]);
        assert.equal(await line(i3), '1000.00,null,0.00,0.00,cash');
        await close(s3);
        assert.equal(await remaining(k3), 5);
        assert.equal(await sub(b3), null);

        // A 0-priced service does not use a card visit.
        const c4 = await client();
        const k4 = await pack({ client: c4, plan: await plan({ value: 50 }) });
        const b4 = await booking({ client: c4, service: FREE, start: '2026-10-25 10:00+06' });
        await settle(b4);
        assert.equal(await remaining(k4), 5);
        assert.equal(await sub(b4), null);

        // A settled card follows a new typed amount (as R4 does for promotions): attendance at catalog 1000 -> 900,
        // then the master types 2000 -> 1800 and the visit row follows.
        const c5 = await client();
        const k5 = await pack({ client: c5, plan: await plan({ value: 10 }) });
        const s5 = await newShift('2026-10-26');
        const b5 = await booking({ client: c5, staff: s5.staff, start: '2026-10-26 10:00+06' });
        await settle(b5);
        assert.equal((await sub(b5)).final_amount, 900);
        const i5 = next();
        await save(s5, [{ clientId: i5, bookingId: b5, clientName: 'C', serviceName: 'S', serviceAmount: 2000, consumablesAmount: 0 }]);
        assert.equal(await line(i5), '1800.00,1800.00,200.00,0.00,cash');
        assert.equal(await sql(`select visit_amount from client_visit_package_uses where client_visit_package_id='${k5}'`), '1800.00');
        await close(s5);
    }
    console.log('PASS M4 a card discounts its service on the typed amount; never above it; 0 gives no visit; re-based on a new amount');

    // ---------------------------------------------------------------- M1 revert returns the line to its base; M2 the right package
    {
        const c = await client();
        const wrong = await pack({ client: c, plan: await plan({ price: 4000, visits: 5 }), price: 4000, until: '2030-01-01' });
        const right = await pack({ client: c, plan: await plan({ price: 3000, visits: 5 }), price: 3000, until: '2099-01-01' });
        const s = await newShift('2026-10-27');
        const b = await booking({ client: c, staff: s.staff, start: '2026-10-27 10:00+06' });
        await settle(b); // the earliest-expiring prepaid package is debited: the wrong one
        assert.equal((await sub(b)).client_visit_package_id, wrong);
        const item = next();
        await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'S', serviceAmount: 800, consumablesAmount: 0 }]);
        assert.equal(await line(item), '800.00,800.00,0.00,800.00,package');
        const use = await sql(`select id from client_visit_package_uses where booking_id='${b}'`);
        const revert = (u, reason = 'Wrong package') => sql(`${asActor()} select revert_visit_package_use('${ids.biz}','${ids.owner}','${u}','${reason}');`).then((v) => JSON.parse(last(v)));
        const r = await revert(use);
        // M1: back to the catalog price 1000 (the base), cash - not the visit value 800.
        assert.equal(r.restoredAmount, 1000);
        assert.equal(await line(item), '1000.00,null,0.00,0.00,cash');
        assert.equal(await remaining(wrong), 5);
        // S6: a re-save without a package chosen keeps the normal price - nothing is debited automatically ...
        const resave = (extra = {}) => save(s, [{ id: item, bookingId: b, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0, ...extra }]);
        await resave();
        assert.equal(await line(item), '1000.00,null,0.00,0.00,cash');
        // ... the reverted package cannot be chosen again, and a package of another business is refused ...
        await resave({ packageId: wrong });
        assert.equal(await line(item), '1000.00,null,0.00,0.00,cash');
        await assert.rejects(resave({ packageId: ids.otherPack }), /22023: SHIFT_ITEMS_INVALID/);
        await assert.rejects(resave({ packageId: 'not-a-uuid' }), /22023: SHIFT_ITEMS_INVALID/);
        // M2: the re-save with the right package chosen takes it (the reverted one is skipped for this booking) ...
        await resave({ packageId: right });
        assert.equal(await line(item), '600.00,600.00,0.00,600.00,package');
        // ... and a save that does not send the key keeps the choice.
        await resave();
        assert.equal(await line(item), '600.00,600.00,0.00,600.00,package');
        assert.equal(await remaining(right), 5, 'the save only previews');
        // ... and the close debits it for real.
        await close(s);
        assert.equal((await sub(b)).client_visit_package_id, right);
        assert.deepEqual([await remaining(right), await remaining(wrong)], [4, 5]);
        assert.equal(await sql(`select count(*) from client_visit_package_uses where booking_id='${b}'`), '2');
        // A closed shift's visit is not reverted.
        const use2 = await sql(`select id from client_visit_package_uses where booking_id='${b}' and reverted_at is null`);
        await assert.rejects(revert(use2), /22023: PACKAGE_USE_SHIFT_CLOSED/);
        // L7: a use whose booking was deleted, on a day a shift of the business closed, is refused too.
        await sql(`update client_visit_package_uses set booking_id=null,used_at='2026-10-27 12:00+06' where id='${use2}'`);
        await assert.rejects(revert(use2), /22023: PACKAGE_USE_SHIFT_CLOSED/);
    }
    console.log('PASS M1/M2 a revert returns the line to its base; a re-save and the close take the right package; closed days refuse');

    // ---------------------------------------------------------------- M5 a package sold after the visit
    {
        const c = await client();
        const s = await newShift('2026-10-28');
        const early = await booking({ client: c, staff: s.staff, start: '2026-10-28 10:00+06' });
        const later = await booking({ client: c, staff: s.staff, start: '2026-10-28 15:00+06' });
        const i1 = next(), i2 = next();
        // The master saves both lines in cash before the sale.
        await save(s, [
            { clientId: i1, bookingId: early, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 },
            { clientId: i2, bookingId: later, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 },
        ]);
        // The lines were saved at 09:30 that day (the test runs later; a real sale happens after the save).
        await sql(`${asActor()} update staff_shift_items set created_at='2026-10-28 09:30+06' where id in ('${i1}','${i2}')`);
        const k = await pack({ client: c, plan: await plan({ price: 4000, visits: 5 }), price: 4000, purchased: '2026-10-28 11:00+06' });
        await sql(`update bookings set status='paid' where id in ('${early}','${later}')`);
        // 10:00 started before the 11:00 sale; 15:00 starts after it, but its cash line was saved before the sale.
        assert.equal(await lookup(early), 'none');
        assert.equal(await lookup(later), 'none');
        await sql(`update bookings set status='confirmed' where id in ('${early}','${later}')`);
        // The auto-close (no actor) is not blocked and keeps both cash lines.
        await close(s, null);
        assert.equal(await sql(`select status from staff_shifts where id='${s.shift}'`), 'closed');
        assert.equal(await line(i1), '1000.00,null,0.00,0.00,cash');
        assert.equal(await line(i2), '1000.00,null,0.00,0.00,cash');
        assert.equal(await remaining(k), 5);
        // A visit that starts after the sale, without an earlier line, is debited.
        const after = await booking({ client: c, start: '2026-10-29 10:00+06' });
        await settle(after);
        assert.equal((await sub(after)).client_visit_package_id, k);
    }
    console.log('PASS M5 a package sold after the visit, or after its line was saved, never debits it nor blocks the auto-close');

    // ---------------------------------------------------------------- 9 the sale
    {
        const sell = ({ c, p, method = null, branch = null, key = null, check = false, price = null, email = null, phone = null, actor = ids.owner, role = 'service_role' }) =>
            sql(`${asActor(ids.owner, role)} select sell_visit_package('${ids.biz}','${actor}','${c}','${p}',${q(method)},${q(branch)},${q(key)},${check},${price ?? 'null'},${q(email)},${q(phone)});`)
                .then((v) => JSON.parse(last(v)));
        // The confirmed contact the desk found them by (find_accounts_by_contact: the fixture has no auth schema of Supabase, a stub here, dropped at the end of the block).
        const p = await plan({ price: 1500, visits: 5, days: 30, branches: [ids.branch] });
        const stranger = await client();
        await sql(`create table public.test_contacts(id uuid, phone text);
            insert into public.test_contacts values('${stranger}','996700000001');
            create or replace function public.find_accounts_by_contact(p_email text default null, p_phone_digits text default null)
            returns table(id uuid, email text, phone text, full_name text) language sql stable as
            $$ select t.id, null::text, t.phone, null::text from public.test_contacts t where t.phone = p_phone_digits $$;
            grant select on public.test_contacts to service_role;`);
        // Not a client of the business: 404-like, no name.
        await assert.rejects(sell({ c: stranger, p, branch: ids.branch }), /P0002: PACKAGE_CLIENT_NOT_FOUND/);
        await assert.rejects(sell({ c: randomUUID(), p, branch: ids.branch }), /P0002: PACKAGE_CLIENT_NOT_FOUND/);
        await assert.rejects(sell({ c: stranger, p, branch: ids.branch, phone: '+996 700 000 002' }), /PACKAGE_CLIENT_NOT_FOUND/);
        const viaContact = await sell({ c: stranger, p, branch: ids.branch, phone: '+996 700 000 001', key: randomUUID() });
        assert.equal(viaContact.package.client_id, stranger);

        const c = await client();
        await booking({ client: c, start: '2026-09-01 10:00+06', status: 'paid' });
        // Two active branches and a plan of every branch: the branch is required (a plan of one branch takes it, S3,
        // below); foreign, inactive or outside the plan's branches is refused.
        await assert.rejects(sell({ c, p: await plan({ price: 1500, visits: 5 }) }), /22023: PACKAGE_BRANCH_REQUIRED/);
        await assert.rejects(sell({ c, p, branch: FOREIGN_BRANCH }), /22023: PACKAGE_BRANCH_INVALID/);
        await assert.rejects(sell({ c, p, branch: BRANCH2 }), /22023: PACKAGE_BRANCH_INVALID/);
        // The price the seller saw.
        await assert.rejects(sell({ c, p, branch: ids.branch, check: true, price: 1000 }), /PT409: PACKAGE_PRICE_CHANGED/);
        // Not a manager.
        await assert.rejects(sell({ c, p, branch: ids.branch, actor: ids.staffUser }), /42501: FINANCE_FORBIDDEN/);
        await assert.rejects(sell({ c, p, branch: ids.branch, role: 'authenticated' }), /permission denied/);
        const key = randomUUID();
        const sold = await sell({ c, p, branch: ids.branch, method: 'card', key, check: true, price: 1500 });
        assert.equal(sold.replayed, false);
        const today = await sql(`select (statement_timestamp() at time zone 'Asia/Bishkek')::date`);
        const expectUntil = await sql(`select ('${today}'::date + 29)::text`);
        // L1: 30 days = today .. today + 29.
        assert.deepEqual([sold.package.valid_until, sold.package.sale_price, sold.package.payment_method, sold.package.branch_id, sold.package.kind, sold.package.visits_total],
            [expectUntil, 1500, 'card', ids.branch, 'prepaid', 5]);
        // Replay of the same request; the same key for something else is refused.
        assert.equal((await sell({ c, p, branch: ids.branch, method: 'card', key })).replayed, true);
        await assert.rejects(sell({ c, p, branch: ids.branch, method: 'cash', key }), /PT409: PACKAGE_SALE_REQUEST_REUSED/);
        // The name on the sale is the one of the client's card, and the money reports show it.
        const named = async (name, phone = null, visited = true) => {
            const id = await client();
            await sql(`insert into profiles(id,full_name) values('${id}',${q(name)}); update auth.users set phone=${q(phone)},phone_confirmed_at=${phone ? 'now()' : 'null'} where id='${id}';`);
            if (visited) await sql(`update bookings set client_name=' ' where id='${await booking({ client: id, start: '2026-09-02 10:00+06', status: 'paid' })}'`);
            return id;
        };
        const visit = async (c, name, start, phone = null) => sql(`update bookings set client_name='${name}',client_phone=${q(phone)} where id='${await booking({ client: c, start, status: 'paid' })}'`);
        const soldAs = async (c) => (await sell({ c, p, branch: ids.branch, key: randomUUID() })).package.client_name;
        const [profile, visits, guest, listed, nobody] = [await named(' Из профиля '), await named(null), await named(null, '996700000011'), await named(null, '996700000012'), await named(null)];
        await visit(profile, 'Из записи', '2026-09-03 10:00+06');
        await visit(visits, 'Раньше', '2026-09-03 11:00+06');
        await visit(visits, ' Из последней записи ', '2026-09-04 11:00+06');
        await visit(null, 'Гость', '2026-08-01 11:00+06', '0700 00-00-11');
        await sql(`insert into business_clients(biz_id,phone_e164,imported_name,imported_at) values('${ids.biz}','+996700000012','Из списка',now()),('${ids.otherBiz}','+996700000011','У соседей',now())`);
        const known = { [profile]: 'Из профиля', [visits]: 'Из последней записи', [guest]: 'Гость', [listed]: 'Из списка', [nobody]: null };
        for (const [id, name] of Object.entries(known)) assert.equal(await soldAs(id), name);
        const byPhone = await named(null, '996700000013', false);
        await sql(`insert into public.test_contacts values('${byPhone}','996700000013'); insert into business_clients(biz_id,phone_e164,imported_name,imported_at) values('${ids.biz}','+996700000013','По номеру',now());`);
        assert.equal((await sell({ c: byPhone, p, branch: ids.branch, phone: '+996 700 000 013', key: randomUUID() })).package.client_name, 'По номеру');
        const report = JSON.parse(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${today}','${today}',null);`));
        for (const [id, name] of Object.entries(known)) assert.ok(JSON.stringify(report).includes(JSON.stringify(name)), `${name} is in the report (${id})`);
        // The sales made before the migration get the name the same way; a name that is there and a client nobody can name stay as they are.
        await sql(`update client_visit_packages set client_name=case client_id when '${listed}' then 'Как продали' end where client_id in ('${Object.keys(known).join("','")}');`);
        await sql(await migrationPart('20261231770000_sold_package_keeps_the_known_name.sql', 'update public.client_visit_packages cvp', 'commit;'));
        for (const [id, name] of Object.entries({ ...known, [listed]: 'Как продали' })) assert.equal(await sql(`select coalesce(client_name,'-') from client_visit_packages where client_id='${id}'`), name ?? '-');
        // A switched-off plan is not for sale.
        await sql(`update visit_package_plans set is_active=false where id='${p}'`);
        await assert.rejects(sell({ c, p, branch: ids.branch }), /P0001: PACKAGE_PLAN_INACTIVE/);
        await assert.rejects(sell({ c, p: randomUUID(), branch: ids.branch }), /P0002: PACKAGE_PLAN_NOT_FOUND/);
        await sql(`drop function public.find_accounts_by_contact(text,text); drop table public.test_contacts;`);
    }
    console.log('PASS sale: client of the business only, branch required and checked, expected price, idempotent, N days, the name of the card');

    // ---------------------------------------------------------------- D2 cancel / refund
    {
        const cancel = (pk, { key = randomUUID(), reason = 'Sold by mistake', expected = null, actor = ids.owner } = {}) =>
            sql(`${asActor()} select cancel_visit_package_sale('${ids.biz}','${actor}','${pk}','${reason}','${key}',${expected ?? 'null'});`).then((v) => JSON.parse(last(v)));
        const c = await client();
        const p = await plan({ price: 1000, visits: 3 });
        const today = await sql(`select (statement_timestamp() at time zone 'Asia/Bishkek')::date`);
        const k = await pack({ client: c, plan: p, price: 1000, remaining: 3, purchased: `${today} 08:00+06` });
        // One visit used (333.33).
        const b = await booking({ client: c, start: `${today} 09:00+06` });
        await settle(b);
        assert.equal((await sub(b)).final_amount, 333.33);
        await assert.rejects(cancel(k, { reason: ' x ' }), /22023: PACKAGE_CANCEL_REASON_REQUIRED/);
        await assert.rejects(cancel(k, { actor: ids.staffUser }), /42501: FINANCE_FORBIDDEN/);
        await assert.rejects(cancel(k, { expected: 1000 }), /PT409: PACKAGE_REFUND_CHANGED/);
        const key = randomUUID();
        const finance = async () => JSON.parse(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${today}','${today}',null);`));
        const advanceBefore = (await finance()).advanceRemaining;
        const r = await cancel(k, { key, expected: 666.67 });
        assert.deepEqual([r.refundAmount, r.refundMethod, r.alreadyCancelled], [666.67, 'cash', false]);
        assert.equal(await remaining(k), 0);
        // Idempotent; the same key for another package is refused.
        assert.equal((await cancel(k, { key })).alreadyCancelled, true);
        const k2 = await pack({ client: c, plan: p, price: 1000, remaining: 3 });
        await assert.rejects(cancel(k2, { key }), /PT409: PACKAGE_CANCEL_REQUEST_REUSED/);
        // A cancelled package matches no visit, and its visits cannot be reverted any more.
        const b2 = await booking({ client: c, start: `${today} 10:00+06` });
        await sql(`delete from client_visit_packages where id='${k2}'`);
        await settle(b2);
        assert.equal(await sub(b2), null);
        const use = await sql(`select id from client_visit_package_uses where booking_id='${b}'`);
        await assert.rejects(sql(`${asActor()} select revert_visit_package_use('${ids.biz}','${ids.owner}','${use}','Mistake');`), /PT409: PACKAGE_CANCELLED/);
        // A free discount card refunds 0.
        const free = await pack({ client: c, plan: await plan({ value: 10 }) });
        assert.equal((await cancel(free)).refundAmount, 0);
        // Reports: the refund on the cancel day in the sale's branch and method; no advance left for it.
        const cash = JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${today}','${ids.branch}');`));
        const a = cash.branches[0];
        // Sales stay gross (the cancelled 1000 is still today's sale, with the ones of the sale block above).
        const soldToday = Number(await sql(`select sum(sale_price) from client_visit_packages
            where branch_id='${ids.branch}' and (purchased_at at time zone 'Asia/Bishkek')::date='${today}'`));
        assert.deepEqual([a.packageSales, a.packageRefunds, a.packageRefundsCash], [soldToday, 666.67, 666.67]);
        assert.ok(soldToday >= 1000);
        assert.equal(a.expectedCash, a.cash + a.packageSalesCash - 666.67 - a.cashPayouts);
        const fin = JSON.parse(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${today}','${today}',null);`));
        assert.deepEqual([fin.refunds.total, fin.refunds.cash, fin.refunds.count], [666.67, 666.67, 1]);
        assert.equal(fin.refundsList[0].reason, 'Sold by mistake');
        // S4: the use of the cancelled package is marked, so the site hides its «Отменить списание».
        const cancelledUse = fin.uses.find((u) => u.packageId === k);
        assert.ok(cancelledUse?.packageCancelled === true && cancelledUse.packageCancelledAt, 'packageCancelled on a use of a cancelled package');
        assert.ok(!fin.salesList.some((x) => x.id === k && x.cancelledAt === null));
        // The cancelled sale owes no advance any more: 1000 - 333.33 used = 666.67 less.
        assert.equal(Math.round((advanceBefore - fin.advanceRemaining) * 100) / 100, 666.67);
    }
    console.log('PASS D2 cancel: server-computed refund, idempotent, stops matching, in the cash and package reports');

    // ---------------------------------------------------------------- 20261227090200: the review fixes
    {
        const cancel = (pk, { key = randomUUID(), expected = null } = {}) =>
            sql(`${asActor()} select cancel_visit_package_sale('${ids.biz}','${ids.owner}','${pk}','Sold by mistake','${key}',${expected ?? 'null'});`).then((v) => JSON.parse(last(v)));
        // A promotion of the second branch: the visits below in A2 get it, the scenarios above (branch A) do not.
        const promo = next();
        const addPromo = () => sql(`insert into branch_promotions(id,biz_id,branch_id,promotion_type,title_ru,params)
            values('${promo}','${ids.biz}','${BRANCH2}','first_visit_discount','First visit','{"discount_percent":10}')`);

        // S1, the review's scenario: the line is entered at 10:00 without a benefit, a prepaid package is sold at 10:30
        // for a visit at 11:00, the save at 11:30 prices a promotion, the close keeps it (no flip, no refused close).
        {
            const c = await client();
            const s = await newShift('2026-11-02');
            const b = await booking({ client: c, staff: s.staff, branch: BRANCH2, start: '2026-11-02 11:00+06' });
            const item = next();
            await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 }]);
            assert.equal(await line(item), '1000.00,null,0.00,0.00,cash');
            await sql(`${asActor()} update staff_shift_items set created_at='2026-11-02 10:00+06' where id='${item}'`);
            const k = await pack({ client: c, plan: await plan({ price: 4000, visits: 5 }), price: 4000, purchased: '2026-11-02 10:30+06' });
            await addPromo();
            await save(s, [{ id: item, bookingId: b, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 }]);
            assert.equal(await line(item), '900.00,900.00,100.00,0.00,cash');
            await close(s); // a manual close: no SHIFT_PRICING_CHANGED
            assert.equal(await sql(`select status from staff_shifts where id='${s.shift}'`), 'closed');
            assert.equal(await line(item), '900.00,900.00,100.00,0.00,cash');
            assert.equal(await sub(b), null);
            assert.equal(await sql(`select promotion_applied->>'final_amount' from bookings where id='${b}'`).then(Number), 900);
            assert.equal(await remaining(k), 5);
        }
        console.log('PASS S1 a line entered before the sale never flips to the package, even once a promotion is saved on it');

        // N6: the services a prepaid package does not cover get the promotion (10% of the colour 5000 = 4500).
        {
            const c = await client();
            const k = await pack({ client: c, plan: await plan({ price: 4000, visits: 5, service: ids.service }), price: 4000 });
            const s = await newShift('2026-11-03');
            const b = await booking({ client: c, staff: s.staff, branch: BRANCH2, start: '2026-11-03 10:00+06', extra: [COLOR] });
            await settle(b);
            let st = await sub(b);
            assert.deepEqual([st.kind, st.final_amount, st.package_amount, st.discount_amount, st.uncovered_amount, st.promotion?.final_amount],
                ['prepaid', 5300, 800, 500, 5000, 4500]);
            assert.equal(await sql(`select count(*) from client_promotion_usage where booking_id='${b}' and usage_data ? 'with_package'`), '1');
            assert.equal(await sql(`select coalesce(promotion_applied::text,'null') from bookings where id='${b}'`), 'null');
            // The master types the usual 6000: the line is 800 (package) + 4500, discount 500, cash for the rest.
            const item = next();
            await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'Two', serviceAmount: 6000, consumablesAmount: 0, paymentMethod: 'cash' }]);
            assert.equal(await line(item), '5300.00,5300.00,500.00,800.00,cash');
            // Master 60% of turnover + discount: (5300 + 500) * 0.6.
            assert.equal(await shiftRow(s), '5300.00,500.00,3480');
            // A revert of the package visit takes the promotion given with it away too; the line is back at 6000.
            const use = await sql(`select id from client_visit_package_uses where booking_id='${b}'`);
            const r = JSON.parse(last(await sql(`${asActor()} select revert_visit_package_use('${ids.biz}','${ids.owner}','${use}','Wrong package');`)));
            assert.equal(r.restoredAmount, 6000);
            assert.equal(await line(item), '6000.00,null,0.00,0.00,cash');
            assert.equal(await sql(`select count(*) from client_promotion_usage where booking_id='${b}'`), '0');
            assert.equal(await remaining(k), 5);
            await close(s);
            assert.equal(await line(item), '6000.00,null,0.00,0.00,cash');
            st = await sub(b);
            assert.equal(st, null);

            // A card ties with the promotion on the whole booking (10% of 6000 = 600 = 100 card + 500 promotion on the
            // colour): the tie keeps the card, and the colour still gets the promotion.
            const c2 = await client();
            await pack({ client: c2, plan: await plan({ value: 10, service: ids.service }) });
            const b2 = await booking({ client: c2, branch: BRANCH2, start: '2026-11-04 10:00+06', extra: [COLOR] });
            await settle(b2);
            const st2 = await sub(b2);
            assert.deepEqual([st2.kind, st2.final_amount, st2.discount_amount, st2.promotion?.final_amount], ['discount_card', 5400, 600, 4500]);
        }
        console.log('PASS N6 the services a package does not cover get the promotion; a revert takes it back; the card ties fairly');

        // N5: one prepaid visit covers one haircut of a booking with two haircuts; the second is paid as usual.
        {
            const c = await client();
            await pack({ client: c, plan: await plan({ price: 4000, visits: 5, service: ids.service }), price: 4000 });
            const b = await booking({ client: c, start: '2026-11-05 10:00+06', extra: [ids.service] });
            await settle(b);
            const st = await sub(b);
            assert.deepEqual([st.final_amount, st.package_amount, st.covered_amount, st.uncovered_amount], [1800, 800, 1000, 1000]);
        }
        console.log('PASS N5 one package visit covers one line of its service');

        // S5: a cancel waits for the close of a shift whose line the package will pay; N8: an expired package refunds 0.
        {
            const c = await client();
            const k = await pack({ client: c, plan: await plan({ price: 4000, visits: 5 }), price: 4000 });
            const s = await newShift('2026-11-06');
            const b = await booking({ client: c, staff: s.staff, start: '2026-11-06 10:00+06' });
            const item = next();
            await save(s, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0 }]);
            assert.equal(await line(item), '800.00,800.00,0.00,800.00,package');
            await assert.rejects(cancel(k), /PT409: PACKAGE_VISIT_PENDING/);
            await close(s);
            assert.equal(await remaining(k), 4);
            const r = await cancel(k, { expected: 3200 });
            assert.deepEqual([r.refundAmount, r.alreadyCancelled], [3200, false]);
            // N8: the unused visits of an expired package are forfeited.
            const expired = await pack({ client: c, plan: await plan({ price: 1000, visits: 3 }), price: 1000, remaining: 3, until: '2026-01-05' });
            const n8 = await cancel(expired, { expected: 0 });
            assert.deepEqual([n8.refundAmount, n8.refundMethod], [0, null]);
        }
        console.log('PASS S5 a cancel waits for the open shift that will use the package; N8 an expired package refunds 0');

        // S3: the sale without a branch takes the plan's only branch, else the business's only one; else it is required.
        {
            const c = await client();
            await booking({ client: c, start: '2026-09-01 10:00+06', status: 'paid' });
            const sell = (p, branch = null) => sql(`${asActor()} select sell_visit_package('${ids.biz}','${ids.owner}','${c}','${p}',null,${q(branch)},'${randomUUID()}',false,null,null,null);`)
                .then((v) => JSON.parse(last(v)));
            // The contact lookup the sale may call (the fixture has no Supabase auth schema): a stub finding nobody.
            await sql(`create or replace function public.find_accounts_by_contact(p_email text default null, p_phone_digits text default null)
                returns table(id uuid, email text, phone text, full_name text) language sql stable as $$ select null::uuid, null::text, null::text, null::text where false $$;`);
            const p2 = await plan({ price: 1000, visits: 2, branches: [BRANCH2] });
            assert.equal((await sell(p2)).package.branch_id, BRANCH2);
            await assert.rejects(sell(await plan({ price: 1000, visits: 2 })), /22023: PACKAGE_BRANCH_REQUIRED/);
            const BRANCH3 = next();
            await sql(`insert into branches(id,biz_id,name,is_active) values('${BRANCH3}','${ids.biz}','A3',false)`);
            await assert.rejects(sell(await plan({ price: 1000, visits: 2, branches: [BRANCH3] })), /22023: PACKAGE_BRANCH_INVALID/);
            await sql('drop function public.find_accounts_by_contact(text,text);');
        }
        console.log('PASS S3 the sale without a branch: the plan\'s only branch, else required');

        // S8: a legacy card plan without a discount can be renamed and switched off; a change of its discount is checked.
        {
            const p = next();
            await sql(`alter table visit_package_plans disable trigger visit_package_plans_card_terms;
                insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value)
                values('${p}','${ids.biz}','Legacy 0',5,30,'percent',0);
                alter table visit_package_plans enable trigger visit_package_plans_card_terms;`);
            await sql(`update visit_package_plans set name_ru='Legacy renamed', is_active=false, discount_type='percent', discount_value=0 where id='${p}'`);
            assert.equal(await sql(`select name_ru||','||is_active from visit_package_plans where id='${p}'`), 'Legacy renamed,false');
            await assert.rejects(sql(`update visit_package_plans set discount_value=0.5 where id='${p}'`), /23514: visit_package_plans_card_discount_check/);
            await assert.rejects(sql(`update visit_package_plans set discount_type='fixed_price' where id='${p}'`), /visit_package_plans_card_discount_check/);
            await sql(`update visit_package_plans set discount_value=15 where id='${p}'`);
            await assert.rejects(sql(`update visit_package_plans set price=null, discount_value=0 where id='${p}'`), /visit_package_plans_card_discount_check/);
        }
        console.log('PASS S8 a legacy card plan is renamed and switched off; changing its discount is checked');

        // S7: a client reads their packages without the audit columns (the grants of the migration; the fixture grants
        // every table to authenticated, so they are applied again here).
        {
            const text = (await fs.readFile(new URL('../supabase/migrations/20261227090200_visit_package_review_fixes.sql', import.meta.url), 'utf8')).replace(/\r/g, '');
            const grants = text.slice(text.indexOf('revoke select on table public.client_visit_packages'), text.indexOf('-- ---------------------------------------------------------------- S6'));
            await sql(grants);
            // 20261231770000: the name the salon knows the client by is not for the client's own session either.
            await sql(await migrationPart('20261231770000_sold_package_keeps_the_known_name.sql', 'revoke select (client_name)', 'update public.client_visit_packages cvp'));
            const asClient = (q2) => sql(`${asActor(ids.client, 'authenticated')} ${q2}`);
            await asClient(`select count(*) from (select id, client_id, plan_id, remaining_visits, visits_total, valid_until, kind, plan_name_ru, cancelled_at, refund_amount, sale_price from client_visit_packages) x;`);
            for (const column of ['cancel_reason', 'cancelled_by', 'cancel_request_id', 'request_id', 'sold_by', 'client_name']) {
                await assert.rejects(asClient(`select ${column} from client_visit_packages;`), /permission denied/, column);
            }
            await assert.rejects(asClient('select * from client_visit_packages;'), /permission denied/);
            await assert.rejects(sql(`${asActor(ids.client, 'anon')} select id from client_visit_packages;`), /permission denied/);
            await sql('grant select on public.client_visit_packages to authenticated');
        }
        console.log('PASS S7 clients read their packages without cancel_reason, cancelled_by, sold_by, request ids and the name the salon knows them by');
    }

    // ---------------------------------------------------------------- «Разделы»: the owner switches «Пакеты визитов» off (20261231210000)
    {
        const section = (on) => sql(`set role service_role; select set_business_section('${ids.biz}','visit_packages',${on},'${ids.owner}');`);
        const obligations = async () => JSON.parse(await sql(`set role service_role; select business_section_obligations('${ids.biz}');`));
        const sale = (c, p, key) => `select sell_visit_package('${ids.biz}','${ids.owner}','${c}','${p}','cash','${ids.branch}','${key}');`;
        const sell = (c, p, key) => sql(`${asActor()} ${sale(c, p, key)}`).then((v) => JSON.parse(last(v)));
        // Somebody the business knows: the sale asks for a booking.
        const guest = async () => { const id = await client(); await booking({ client: id, start: '2026-01-05 10:00+06', status: 'cancelled' }); return id; };
        // The contact lookup the sale may call (the fixture has no Supabase auth schema): a stub finding nobody.
        await sql(`create function public.find_accounts_by_contact(p_email text default null, p_phone_digits text default null)
            returns table(id uuid, email text, phone text, full_name text) language sql stable as $$ select null::uuid, null::text, null::text, null::text where false $$;`);
        const before = await obligations();
        const c = await guest();
        const p = await plan({ price: 4000, visits: 5, service: ids.service });
        const idle = await plan({ price: 4000, visits: 5, service: ids.service, active: false, name: 'Idle' });
        const key = next();
        const k = (await sell(c, p, key)).package.id;
        const two = await pack({ client: c, plan: p, remaining: 2, price: 2000 });
        await pack({ client: c, plan: p, remaining: 0, total: 5 });
        await pack({ client: await client(), plan: p, remaining: 3, until: '2020-01-01' });
        const counted = await obligations();
        assert.deepEqual([counted.packages - before.packages, counted.package_clients - before.package_clients, counted.package_visits - before.package_visits],
            [2, 1, 7], 'one client, two packages, no used up and no expired ones');
        const stored = () => sql(`select md5((select string_agg(x::text,'|' order by id) from visit_package_plans x)||(select string_agg(x::text,'|' order by id) from client_visit_packages x))`);
        const snapshot = await stored();
        await section(false);
        assert.equal(await stored(), snapshot, 'switching off changes no type and no sold package');
        // Nothing new: no sale, no type, no restart of a type, whoever asks. Texts and switching a type off stay.
        const off409 = /PT409: SECTION_OFF/;
        await assert.rejects(sell(await guest(), p, next()), off409);
        await assert.rejects(plan({ name: 'New' }), off409);
        await assert.rejects(plan({ name: 'New', active: false }), off409);
        await assert.rejects(sql(`update visit_package_plans set is_active=true where id='${idle}'`), off409);
        await sql(`update visit_package_plans set name_ru='Renamed idle' where id='${idle}'`);
        // The lost answer of a sale made before the switch is still read by its key.
        assert.deepEqual(await sell(c, p, key).then((v) => [v.replayed, v.package.id]), [true, k]);
        // What was sold works as before: the visit is debited at the shift close, the rest is refunded.
        const s = await newShift('2026-11-21');
        const b = await booking({ client: c, staff: s.staff, start: '2026-11-21 10:00+06' });
        await save(s, [{ clientId: next(), bookingId: b, clientName: 'C', serviceName: 'Haircut', serviceAmount: 1000, consumablesAmount: 0, paymentMethod: 'cash' }]);
        await close(s);
        assert.equal((await sub(b)).kind, 'prepaid');
        assert.equal((await remaining(k)) + (await remaining(two)), 6, 'one visit used');
        await assert.rejects(pack({ client: c, plan: p }), off409, 'not even a direct insert');
        await sql(`${asActor()} select cancel_visit_package_sale('${ids.biz}','${ids.owner}','${k}','Synthetic refund','${next()}');`);
        assert.equal((await obligations()).packages - before.packages, 1);
        // On again: the types are sold as before.
        await section(true);
        assert.equal(await sql(`select is_active from visit_package_plans where id='${p}'`), 't');
        await sell(await guest(), p, next());

        // Race: a sale in flight is waited for; one that starts during the switch is refused.
        const racing = next();
        const racer = await guest(), late = await guest();
        const holder = sql(`${asActor()} begin; ${sale(racer, p, racing)} select pg_sleep(2); commit;`);
        await delay(800);
        const started = Date.now();
        await section(false);
        assert.ok(Date.now() - started > 500, 'the switch waited for the sale');
        await holder;
        assert.equal(await sql(`select count(*) from client_visit_packages where request_id='${racing}'`), '1');
        await section(true);
        const switching = sql(`begin; select set_business_section('${ids.biz}','visit_packages',false,'${ids.owner}'); select pg_sleep(2); commit;`);
        await delay(800);
        await Promise.all([switching, assert.rejects(sell(late, p, next()), off409)]);

        // A new business starts without supplies, packages and gift certificates; what is set already is kept; existing businesses are not touched.
        const fresh = next();
        await sql(`insert into businesses(id,owner_id,name) values('${fresh}','${ids.owner}','Fresh');
            set role service_role; select init_business_sections('${fresh}'); select init_business_sections('${fresh}');`);
        assert.equal(await sql(`select string_agg(section||':'||is_on, ',' order by section) from business_sections where biz_id='${fresh}'`), 'gift_certificates:false,supplies:false,visit_packages:false');
        await sql(`set role service_role; select set_business_section('${fresh}','supplies',true,'${ids.owner}'); select init_business_sections('${fresh}');`);
        assert.equal(await sql(`select is_on from business_sections where biz_id='${fresh}' and section='supplies'`), 't');
        assert.equal(await sql(`select count(*) from business_sections where biz_id='${ids.otherBiz}'`), '0');
        for (const fn of ['business_section_obligations(uuid)', 'init_business_sections(uuid)']) {
            assert.equal(await sql(`select has_function_privilege('anon','public.${fn}','execute')||','||has_function_privilege('authenticated','public.${fn}','execute')||','||has_function_privilege('service_role','public.${fn}','execute')`), 'false,false,true', fn);
        }
        await sql('drop function public.find_accounts_by_contact(text,text);');
    }
    console.log('PASS sections: packages off refuses sales and new types, sold ones are used and refunded, races, new businesses');

    await applyBookingPrices(sql);
    await assertLiveFunctions(sql, { suite: 'test-visit-packages-db.mjs' });
    console.log('PASS live function parity');
} finally {
    if (created) await docker(['rm', '-f', container]).catch(() => {});
}
