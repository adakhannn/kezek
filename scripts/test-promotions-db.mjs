// Disposable Docker PostgreSQL only (synthetic finance fixture, lib/finance-transaction-fixture.mjs); no Supabase
// connection or credentials.
// node scripts/test-promotions-db.mjs
//
// 20261226090400_promotions_fix_pack (lead decisions R1-R7, 10 Dec 2026):
//   - R2: params CHECK by type (integer N 2..1000, integer percent 1..100); a legacy bad row never blocks
//     attendance or a shift save, the promotion simply does not apply;
//   - R1: birthday / referral rows are never applied; R6 public read hides them;
//   - R3: N-th visit counts earlier paid visits in the branch whatever their end time; first visit is per
//     business; two bookings at the same start never both get it, sequentially or in parallel sessions;
//   - R4: the discount follows the master's line amount (never the catalog), an echoed benefit price keeps its
//     base, a settled promotion is re-based on a new typed amount; master share on the pre-discount amount;
//   - R5: a discount card and a promotion: the larger benefit wins, the other one is not consumed;
//   - R6: deactivated_at is tracked; a promotion switched off after the visit started still applies;
//   - R7: revert_promotion_use restores the line, removes the usage, journals the reason, refuses a closed shift.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, day, asActor } from './lib/finance-transaction-fixture.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, assertLiveFunctions } from './lib/live-schema.cjs';

const container = `kezek-promotions-test-${randomUUID()}`;
function docker(args, input = '', { both = false } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawn('docker', args, { windowsHide: true }); let out = '', err = '';
        p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', reject);
        p.on('close', (code) => (code === 0 ? resolve((both ? out + err : out).trim()) : reject(new Error(err || out || `exit ${code}`))));
        p.stdin.end(input);
    });
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (text) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], text);
const last = (text) => text.split(/\r?\n/).pop();
const lit = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const uid = (n) => `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const attendance = (booking, biz = ids.biz, actor = ids.owner) =>
    sql(`${asActor()} select mark_booking_attendance_command('${booking}','${biz}','${actor}',true);`).then((v) => JSON.parse(last(v)));
// The settlement RPC is closed to every API role: the trusted backend identity as the table owner, like the finance suite.
const settle = (booking) => sql(`set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${booking}','paid');`);
const applied = async (booking) => {
    const v = await sql(`select coalesce(promotion_applied::text,'null') from bookings where id='${booking}'`);
    return JSON.parse(v);
};
const usages = (where) => sql(`select count(*) from client_promotion_usage where ${where}`).then(Number);
let n = 100;
const booking = async ({ client, branch = ids.branch, staff = ids.staff, biz = ids.biz, service = ids.service, start, end, status = 'confirmed', id = uid(++n) }) => {
    await sql(`insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at,status)
        values('${id}','${biz}','${branch}','${staff}','${service}',${client ? `'${client}'` : 'null'},'${start}','${end ?? start}','${status}')`);
    return id;
};
const client = async () => { const id = uid(++n); await sql(`insert into auth.users values('${id}')`); return id; };
const promo = async (type, params, { biz_id = ids.biz, branch_id = ids.branch, ...extra } = {}) => {
    const id = uid(++n);
    const cols = Object.keys(extra), vals = Object.values(extra).map((v) => (v === null ? 'null' : `'${v}'`));
    await sql(`insert into branch_promotions(id,biz_id,branch_id,promotion_type,title_ru,params${cols.map((c) => `,${c}`).join('')})
        values('${id}','${biz_id}','${branch_id}','${type}','Synthetic ${type}',${lit(params)}${vals.map((v) => `,${v}`).join('')})`);
    return id;
};
// Switching off alone keeps the promotion for visits that already started (R6); the cases retire it fully.
const off = (id) => sql(`update branch_promotions set is_active=false,valid_to='2000-01-01' where id='${id}'`);
const offAll = () => sql(`update branch_promotions set is_active=false,valid_to='2000-01-01'`);

let created = false;
try {
    await docker(['info', '--format', '{{.ServerVersion}}']);
    await docker(['run', '--detach', '--rm', '--network', 'none', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]); created = true;
    let ready = false;
    // The image first runs a temporary init server and restarts: wait for the end of init, not the first answer.
    for (let i = 0; i < 120 && !ready; i++) {
        try {
            const logs = await docker(['logs', container], '', { both: true });
            if (logs.includes('PostgreSQL init process complete')) { await sql('select 1'); ready = true; }
        } catch { /* not up yet */ }
        if (!ready) await delay(500);
    }
    assert.ok(ready, 'PostgreSQL failed to start');
    await setupFinanceFixture(sql);
    // A second master and a second branch of business A; services at 1000 and a 1000-2000 range.
    const STAFF2 = uid(1), BRANCH2 = uid(2), RANGE = uid(3);
    await sql(`insert into branches(id,biz_id,name) values('${BRANCH2}','${ids.biz}','A2');
        insert into staff(id,biz_id,branch_id,user_id,full_name) values('${STAFF2}','${ids.biz}','${ids.branch}','${ids.owner}','Synthetic staff A2');
        insert into services values('${RANGE}','${ids.biz}',1000,2000);
        -- The fixture's packages belong to the fixture client only; the promotion cases use their own clients.
        update branch_promotions set is_active=false;`);
    console.log('PASS fixture with the promotions fix pack');

    // ---------------------------------------------------------------- R2 CHECK
    const bad = [
        ['free_after_n_visits', { visit_count: 1 }], ['free_after_n_visits', { visit_count: 2.5 }],
        ['free_after_n_visits', { visit_count: 1001 }], ['free_after_n_visits', { visit_count: '5' }], ['free_after_n_visits', {}],
        ['first_visit_discount', { discount_percent: 0 }], ['first_visit_discount', { discount_percent: 12.5 }],
        ['first_visit_discount', { discount_percent: 101 }], ['first_visit_discount', {}],
    ];
    for (const [type, params] of bad) await assert.rejects(promo(type, params), /branch_promotions_params_by_type_check/, JSON.stringify([type, params]));
    for (const id of [await promo('free_after_n_visits', { visit_count: 2 }), await promo('free_after_n_visits', { visit_count: 1000 }),
        await promo('first_visit_discount', { discount_percent: 100 }), await promo('birthday_discount', {})]) await off(id);
    assert.equal(await sql(`select convalidated from pg_constraint where conname='branch_promotions_params_by_type_check'`), 't');
    console.log('PASS R2 params CHECK: integer N 2..1000, integer percent 1..100, required by type');

    // A legacy row that predates the CHECK (fractional and huge N): attendance and a shift save still work.
    {
        const c = await client();
        const b = await booking({ client: c, start: '2026-10-01 10:00+06', end: '2026-10-01 11:00+06' });
        const out = await sql(`begin;
            alter table branch_promotions drop constraint branch_promotions_params_by_type_check;
            insert into branch_promotions(biz_id,branch_id,promotion_type,title_ru,params) values
              ('${ids.biz}','${ids.branch}','free_after_n_visits','Legacy 2.5','{"visit_count":2.5}'),
              ('${ids.biz}','${ids.branch}','free_after_n_visits','Legacy huge','{"visit_count":99999999999}'),
              ('${ids.biz}','${ids.branch}','free_after_n_visits','Legacy text','{"visit_count":"x"}'),
              ('${ids.biz}','${ids.branch}','first_visit_discount','Legacy 0','{"discount_percent":0}');
            ${asActor()} select (mark_booking_attendance_command('${b}','${ids.biz}','${ids.owner}',true))->>'status';
            reset role; select coalesce(promotion_applied::text,'none') from bookings where id='${b}';
            rollback;`);
        assert.deepEqual(out.split(/\r?\n/).slice(-2), ['paid', 'none']);
        assert.equal(await sql(`select count(*) from pg_constraint where conname='branch_promotions_params_by_type_check'`), '1');
    }
    console.log('PASS R2 a bad legacy param never raises: attendance settles without a promotion');

    // ---------------------------------------------------------------- R1 hidden types
    {
        const c = await client();
        const ids2 = [await promo('birthday_discount', { discount_percent: 50 }), await promo('referral_free', {}), await promo('referral_discount_50', {})];
        await sql(`insert into client_referrals(referrer_id,referred_id,branch_id,biz_id) values('${c}','${ids.client}','${ids.branch}','${ids.biz}')`).catch(() => {});
        const b = await booking({ client: c, start: '2026-10-02 10:00+06' });
        const result = await attendance(b);
        assert.equal(result.status, 'paid'); assert.equal(result.promotion_applied, false);
        for (const id of ids2) await off(id);
    }
    console.log('PASS R1 birthday and referral promotions never apply');

    // ---------------------------------------------------------------- R3 counting
    {
        const first = await promo('first_visit_discount', { discount_percent: 10 });
        // First visit is per business: a paid visit in branch A1 means no first-visit discount in branch A2.
        const regular = await client();
        await booking({ client: regular, start: '2026-09-01 10:00+06', status: 'paid' });
        const firstB2 = await promo('first_visit_discount', { discount_percent: 10 }, { branch_id: BRANCH2 });
        const inB2 = await booking({ client: regular, branch: BRANCH2, start: '2026-10-03 10:00+06' });
        assert.equal((await attendance(inB2)).promotion_applied, false);
        const newcomer = await client();
        const nb = await booking({ client: newcomer, branch: BRANCH2, start: '2026-10-03 12:00+06' });
        assert.equal((await attendance(nb)).promotion_applied, true);
        assert.equal((await applied(nb)).final_amount, 900);
        // A later visit of the newcomer in branch A1 is not a first visit anymore.
        const later = await booking({ client: newcomer, start: '2026-10-04 12:00+06' });
        assert.equal((await attendance(later)).promotion_applied, false);
        await off(firstB2);

        // Two bookings of one client at the same start (two masters): only one gets the first visit,
        // whichever is settled first; settling the higher id first does not let the lower id take it again.
        const twin = await client();
        const lo = await booking({ client: twin, start: '2026-10-05 10:00+06', id: uid(9001) });
        const hi = await booking({ client: twin, staff: STAFF2, start: '2026-10-05 10:00+06', id: uid(9002) });
        assert.equal((await attendance(hi)).promotion_applied, true);
        assert.equal((await attendance(lo)).promotion_applied, false);
        assert.equal(await usages(`client_id='${twin}'`), 1);

        // The same in two parallel sessions: the advisory lock serializes them, exactly one discount.
        const pair = await client();
        const pa = await booking({ client: pair, start: '2026-10-06 10:00+06', id: uid(9101) });
        const pb = await booking({ client: pair, staff: STAFF2, start: '2026-10-06 10:00+06', id: uid(9102) });
        const holder = sql(`begin; set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${pb}','paid'); select pg_sleep(1.5); commit;`);
        await delay(400);
        const waiter = sql(`set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${pa}','paid');`);
        await Promise.all([holder, waiter]);
        assert.equal(await sql(`select count(*) from bookings where id in ('${pa}','${pb}') and status='paid'`), '2');
        assert.equal(await usages(`client_id='${pair}'`), 1);
        await off(first);

        // N-th visit: earlier paid visits count whatever their end time (a visit still running counts).
        const every2 = await promo('free_after_n_visits', { visit_count: 2 });
        const loyal = await client();
        await booking({ client: loyal, start: '2026-10-07 10:00+06', end: '2100-01-01 00:00+06', status: 'paid' });
        const second = await booking({ client: loyal, start: '2026-10-07 12:00+06' });
        assert.equal((await attendance(second)).promotion_applied, true);
        assert.equal((await applied(second)).final_amount, 0);
        const third = await booking({ client: loyal, start: '2026-10-07 14:00+06' });
        assert.equal((await attendance(third)).promotion_applied, false);
        // Parallel N-th: two bookings at the same start, both "2nd" by count: one free.
        const nPair = await client();
        await booking({ client: nPair, start: '2026-10-08 09:00+06', status: 'paid' });
        const na = await booking({ client: nPair, start: '2026-10-08 10:00+06', id: uid(9201) });
        const nb2 = await booking({ client: nPair, staff: STAFF2, start: '2026-10-08 10:00+06', id: uid(9202) });
        await settle(nb2); await settle(na);
        assert.equal(await usages(`client_id='${nPair}'`), 1);
        // A phone-only booking (no account) never gets or counts a promotion.
        const guest = await booking({ client: null, start: '2026-10-08 15:00+06' });
        assert.equal((await attendance(guest)).promotion_applied, false);
        await off(every2);

        // B1 (20261226090500): never more free visits than earned, whatever the settle order. Every 4th visit;
        // the client has 3 paid visits, then A at 14:00 and B at 15:00 the same day. B's id sorts first, so a
        // close settles B before A: B is the 4th by count and free; A must not be free as well.
        const every4 = await promo('free_after_n_visits', { visit_count: 4 });
        const late = await client();
        for (const h of ['09', '10', '11']) await booking({ client: late, start: `2026-10-13 ${h}:00+06`, status: 'paid' });
        const lateA = await booking({ client: late, start: '2026-10-13 14:00+06', id: uid(9302) });
        const lateB = await booking({ client: late, staff: STAFF2, start: '2026-10-13 15:00+06', id: uid(9301) });
        await settle(lateB); await settle(lateA);
        assert.equal(await usages(`client_id='${late}'`), 1);
        assert.equal((await applied(lateB)).final_amount, 0);
        assert.equal(await applied(lateA), null);
        // Two shifts closing at once (two sessions), the later visit's first: exactly one free visit.
        const both = await client();
        for (const h of ['09', '10', '11']) await booking({ client: both, start: `2026-10-14 ${h}:00+06`, status: 'paid' });
        const bothA = await booking({ client: both, start: '2026-10-14 14:00+06', id: uid(9312) });
        const bothB = await booking({ client: both, staff: STAFF2, start: '2026-10-14 15:00+06', id: uid(9311) });
        const first4 = sql(`begin; set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${bothB}','paid'); select pg_sleep(1.5); commit;`);
        await delay(400);
        const second4 = sql(`set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${bothA}','paid');`);
        await Promise.all([first4, second4]);
        assert.equal(await sql(`select count(*) from bookings where id in ('${bothA}','${bothB}') and status='paid'`), '2');
        assert.equal(await usages(`client_id='${both}'`), 1);
        await off(every4);
        // The normal cycle still gives every N-th visit: every 3rd of 7 visits settled in order -> the 3rd and the 6th.
        const every3 = await promo('free_after_n_visits', { visit_count: 3 });
        const cycle = await client();
        const free = [];
        for (let i = 1; i <= 7; i++) {
            const b = await booking({ client: cycle, start: `2026-10-15 ${String(8 + i).padStart(2, '0')}:00+06` });
            await settle(b);
            if (await applied(b)) free.push(i);
        }
        assert.deepEqual(free, [3, 6]);
        await off(every3);
    }
    console.log('PASS R3 counting: per-business first visit, N-th by start order, no double use sequentially or in parallel');
    console.log('PASS B1 N-th visit: a later visit settled first, two closes at once -> one free visit; the cycle gives the 3rd and 6th');

    // ---------------------------------------------------------------- R6 deactivation time
    {
        const p = await promo('first_visit_discount', { discount_percent: 30 });
        assert.equal(await sql(`select deactivated_at is null from branch_promotions where id='${p}'`), 't');
        await sql(`update branch_promotions set is_active=false where id='${p}'`);
        assert.equal(await sql(`select deactivated_at is not null from branch_promotions where id='${p}'`), 't');
        // Switched off after the visit started: the visit keeps the promotion.
        const before = await client();
        const bb = await booking({ client: before, start: '2026-10-09 10:00+06' });
        assert.equal((await attendance(bb)).promotion_applied, true);
        // A visit that starts after it was switched off does not.
        const after = await client();
        const ab = await booking({ client: after, start: '2099-01-01 10:00+06' });
        assert.equal(await sql(`${asActor()} select can_use_promotion('${after}','${ids.branch}','${p}','${ab}')`), 'f');
        await sql(`update branch_promotions set is_active=true where id='${p}'`);
        assert.equal(await sql(`select deactivated_at is null from branch_promotions where id='${p}'`), 't');
        await sql(`update branch_promotions set is_active=false,valid_to='2000-01-01' where id='${p}'`);
    }
    console.log('PASS R6 deactivated_at: set and cleared; a visit that started before the switch-off keeps the promotion');

    // ---------------------------------------------------------------- R5 card vs promotion
    {
        const card5 = uid(7001), card50 = uid(7002), plan5 = uid(7003), plan50 = uid(7004);
        await sql(`insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value) values
            ('${plan5}','${ids.biz}','Card 5',10,1000,'percent',5),('${plan50}','${ids.biz}','Card 50',10,1000,'percent',50)`);
        const p = await promo('first_visit_discount', { discount_percent: 20 });
        const c1 = await client(), c2 = await client();
        // Sold before the visits: 20261227090000 (M5) never debits a visit that started before the sale.
        await sql(`insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,visits_total,purchased_at) values
            ('${card5}','${c1}','${plan5}',10,'2100-01-01',10,'2026-01-01'),('${card50}','${c2}','${plan50}',10,'2100-01-01',10,'2026-01-01')`);
        const b1 = await booking({ client: c1, start: '2026-10-10 10:00+06' });
        const r1 = await attendance(b1);
        assert.equal(r1.promotion_applied, true); assert.equal(r1.subscription_applied, false);
        assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${card5}'`), '10');
        const b2 = await booking({ client: c2, start: '2026-10-10 12:00+06' });
        const r2 = await attendance(b2);
        assert.equal(r2.promotion_applied, false); assert.equal(r2.subscription_applied, true);
        assert.equal(await usages(`client_id='${c2}'`), 0);
        assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${card50}'`), '9');
        // N5 (20261226090500): a prepaid package goes first, even when a card expires earlier and the promotion
        // (20% = 200) beats the card (10% = 100).
        const card10 = uid(7005), prepaid = uid(7006), plan10 = uid(7007), planPre = uid(7008);
        await sql(`insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value) values
            ('${plan10}','${ids.biz}','Card 10',10,1000,'percent',10),('${planPre}','${ids.biz}','Prepaid 3',3,1000,'percent',100)`);
        const c3 = await client();
        await sql(`insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,visits_total,sale_price,payment_method,purchased_at) values
            ('${card10}','${c3}','${plan10}',10,'2099-01-01',10,null,null,'2026-01-01'),('${prepaid}','${c3}','${planPre}',3,'2100-01-01',3,3000,'cash','2026-01-01')`);
        const b3 = await booking({ client: c3, start: '2026-10-10 14:00+06' });
        const r3 = await attendance(b3);
        assert.equal(r3.subscription_applied, true); assert.equal(r3.promotion_applied, false);
        assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${prepaid}'`), '2');
        assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${card10}'`), '10');
        assert.equal(await usages(`client_id='${c3}'`), 0);
        await sql(`update branch_promotions set is_active=false,valid_to='2000-01-01' where id='${p}'`);
    }
    console.log('PASS R5 discount card vs promotion: the larger benefit wins, the other one is untouched; a prepaid package goes first');

    // ---------------------------------------------------------------- R4 base amount, R7 revert
    const rev = async () => Number(await sql(`select ledger_revision from staff_shifts where id='${ids.shift}'`));
    const save = async (items) => JSON.parse(last(await sql(`${asActor()} select save_staff_shift_command('${ids.staff}','${ids.biz}','${day}',${lit(items)},'${ids.owner}',false,${await rev()},'${ids.shift}');`)));
    const line = (id) => sql(`select service_amount::numeric(12,2)||','||coalesce(benefit_price::numeric(12,2)::text,'null')||','||discount_amount::numeric(12,2) from staff_shift_items where id='${id}'`);
    const shiftTotals = () => sql(`select total_amount::numeric(12,2)||','||discount_amount::numeric(12,2)||','||master_share from staff_shifts where id='${ids.shift}'`);
    {
        // The fixture's own booking of this shift is the fixture client's (package holder): mark it no-show-free by
        // cancelling it so the shift has only our lines.
        await sql(`update bookings set status='cancelled' where id='${ids.booking}'`);
        const p = await promo('first_visit_discount', { discount_percent: 20 });
        const c1 = await client(), c2 = await client();
        const b1 = await booking({ client: c1, service: RANGE, start: `${day} 12:00+06`, end: `${day} 13:00+06` });
        const b2 = await booking({ client: c2, start: `${day} 14:00+06`, end: `${day} 15:00+06` });
        const i1 = uid(8001), i2 = uid(8002);
        // A manager marks b2 attended before the master saves the shift: no line yet, the catalog price is the base.
        assert.equal((await attendance(b2)).promotion_applied, true);
        assert.equal((await applied(b2)).original_amount, 1000);
        // The master typed 2000 for the range service (catalog midpoint 1500): 20% off 2000, not off 1500.
        const saved = await save([
            { clientId: i1, bookingId: b1, clientName: 'C1', serviceName: 'Range', serviceAmount: 2000, consumablesAmount: 0 },
            { clientId: i2, bookingId: b2, clientName: 'C2', serviceName: 'Service', serviceAmount: 0, consumablesAmount: 0 },
        ]);
        assert.equal(await line(i1), '1600.00,1600.00,400.00');
        // No amount typed on the settled b2: its snapshot price (base 1000) stays.
        assert.equal(await line(i2), '800.00,800.00,200.00');
        // Master share 60% of turnover + discount: (1600 + 800 + 600) * 0.6 = 1800.
        assert.equal(await shiftTotals(), '2400.00,600.00,1800');
        // Echoing the saved prices keeps the base; nothing compounds.
        await save(saved.items.map((i) => ({ id: i.id, bookingId: i.bookingId, clientName: i.clientName, serviceName: i.serviceName, serviceAmount: i.serviceAmount, consumablesAmount: 0 })));
        assert.equal(await line(i1), '1600.00,1600.00,400.00');
        assert.equal(await line(i2), '800.00,800.00,200.00');
        // Nothing was settled by the saves.
        assert.equal(await sql(`select status from bookings where id='${b1}'`), 'confirmed');
        // b2 was settled by attendance before the master saved (catalog base 1000); now the master types 1500: re-based to 1200.
        await save([
            { id: i1, bookingId: b1, clientName: 'C1', serviceName: 'Range', serviceAmount: 1600, consumablesAmount: 0 },
            { id: i2, bookingId: b2, clientName: 'C2', serviceName: 'Service', serviceAmount: 1500, consumablesAmount: 0 },
        ]);
        assert.equal(await line(i2), '1200.00,1200.00,300.00');
        assert.deepEqual([(await applied(b2)).original_amount, (await applied(b2)).final_amount], [1500, 1200]);

        // R7 revert on the open shift: the line returns to 1500, the usage goes to the journal, totals recomputed.
        const revert = (booking, reason = 'Applied by mistake', actor = ids.owner, biz = ids.biz, role = 'service_role') =>
            sql(`${asActor(ids.owner, role)} select revert_promotion_use('${biz}','${actor}','${booking}',${reason === null ? 'null' : `'${reason}'`});`).then((v) => JSON.parse(last(v)));
        await assert.rejects(revert(b2, '  '), /PROMOTION_REVERT_REASON_REQUIRED/);
        await assert.rejects(revert(b2, 'Mistake', ids.otherOwner), /FINANCE_FORBIDDEN/);
        await assert.rejects(revert(b2, 'Mistake', ids.otherOwner, ids.otherBiz), /PROMOTION_NOT_APPLIED/);
        await assert.rejects(revert(b2, 'Mistake', ids.staffUser), /FINANCE_FORBIDDEN/);
        await assert.rejects(revert(b2, 'Mistake', ids.owner, ids.biz, 'authenticated'), /permission denied/);
        await assert.rejects(revert(b1), /PROMOTION_NOT_APPLIED/);
        const reverted = await revert(b2);
        assert.equal(reverted.restoredAmount, 1500);
        assert.equal(await applied(b2), null);
        assert.equal(await usages(`booking_id='${b2}'`), 0);
        assert.equal(await sql(`select reason||','||(promotion_applied->>'final_amount') from promotion_use_reverts where booking_id='${b2}'`), 'Applied by mistake,1200.00');
        assert.equal(await line(i2), '1500.00,null,0.00');
        // 1600 + 1500 turnover, discount 400: master (3100 + 400) * 0.6 = 2100.
        assert.equal(await shiftTotals(), '3100.00,400.00,2100');
        // A re-save keeps the restored amount and does not re-apply the promotion to the paid booking.
        await save([
            { id: i1, bookingId: b1, clientName: 'C1', serviceName: 'Range', serviceAmount: 1600, consumablesAmount: 0 },
            { id: i2, bookingId: b2, clientName: 'C2', serviceName: 'Service', serviceAmount: 1500, consumablesAmount: 0 },
        ]);
        assert.equal(await line(i2), '1500.00,null,0.00');
        assert.equal(await applied(b2), null);

        // The close settles b1 on its line amount (2000 -> 1600), the price the line shows.
        const snapshot = JSON.parse(last(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${ids.staff}','${ids.shift}');`)));
        await sql(`${asActor()} select close_staff_shift_command('${ids.shift}','${ids.owner}',${await rev()},${lit(snapshot.staff)},${lit({ totalAmount: 3100, totalConsumables: 0, totalDiscount: 400, normalizedPercentMaster: 60, normalizedPercentSalon: 40, finalMasterShare: 2100, finalSalonShare: 1000, hoursWorked: null, hourlyRate: null, guaranteedAmount: 0, topupAmount: 0, closedAt: `${day}T18:00:00+06:00` })});`);
        assert.equal(await sql(`select status from staff_shifts where id='${ids.shift}'`), 'closed');
        assert.deepEqual([(await applied(b1)).original_amount, (await applied(b1)).final_amount], [2000, 1600]);
        // A closed shift's promotion is not undone here (the finance reopen flow is).
        await assert.rejects(revert(b1), /PROMOTION_REVERT_SHIFT_CLOSED/);
        await sql(`update branch_promotions set is_active=false,valid_to='2000-01-01' where id='${p}'`);
    }
    console.log('PASS R4 line amount as the base (typed, echoed, re-based, closed); R7 revert restores, journals, refuses a closed shift');

    // ---------------------------------------------------------------- S1, S2 (20261226090500)
    const revOf = async (shift) => Number(await sql(`select ledger_revision from staff_shifts where id='${shift}'`));
    const saveOn = async (shift, staff, date, items) => JSON.parse(last(await sql(`${asActor()} select save_staff_shift_command('${staff}','${ids.biz}','${date}',${lit(items)},'${ids.owner}',false,${await revOf(shift)},'${shift}');`)));
    const lineOf = (id) => sql(`select service_amount::numeric(12,2)||','||coalesce(benefit_price::numeric(12,2)::text,'null')||','||discount_amount::numeric(12,2) from staff_shift_items where id='${id}'`);
    {
        // S1, the reviewer's numbers: catalog 2000, the master types 1000, a 20% card and a 30% first-visit promotion.
        // Both valued on the catalog (card 400, promotion 600): the promotion wins in the preview and in the close,
        // and is priced on the typed 1000 (R4): 700. The close succeeds on the first try.
        const CAT = uid(4), SHIFT2 = uid(5), cardPlan = uid(7010), card = uid(7011);
        await sql(`insert into services values('${CAT}','${ids.biz}',2000,2000);
            insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${SHIFT2}','${STAFF2}','${ids.biz}','${ids.branch}','${day}','${day} 09:00+06');
            insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value) values('${cardPlan}','${ids.biz}','Card 20',10,1000,'percent',20);`);
        const p = await promo('first_visit_discount', { discount_percent: 30 });
        const c = await client();
        await sql(`insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,visits_total,purchased_at) values('${card}','${c}','${cardPlan}',10,'2100-01-01',10,'2026-01-01')`);
        const b = await booking({ client: c, staff: STAFF2, service: CAT, start: `${day} 16:00+06`, end: `${day} 17:00+06` });
        const item = uid(8101);
        await saveOn(SHIFT2, STAFF2, day, [{ clientId: item, bookingId: b, clientName: 'C', serviceName: 'Catalog 2000', serviceAmount: 1000, consumablesAmount: 0 }]);
        assert.equal(await lineOf(item), '700.00,700.00,300.00');
        const snapshot = JSON.parse(last(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${STAFF2}','${SHIFT2}');`)));
        await sql(`${asActor()} select close_staff_shift_command('${SHIFT2}','${ids.owner}',${await revOf(SHIFT2)},${lit(snapshot.staff)},${lit({ totalAmount: 700, totalConsumables: 0, totalDiscount: 300, normalizedPercentMaster: 60, normalizedPercentSalon: 40, finalMasterShare: 600, finalSalonShare: 100, hoursWorked: null, hourlyRate: null, guaranteedAmount: 0, topupAmount: 0, closedAt: `${day}T18:00:00+06:00` })});`);
        assert.equal(await sql(`select status from staff_shifts where id='${SHIFT2}'`), 'closed');
        assert.deepEqual([(await applied(b)).original_amount, (await applied(b)).final_amount], [1000, 700]);
        assert.equal(await lineOf(item), '700.00,700.00,300.00');
        assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${card}'`), '10');

        // S2: revert locks the master and the shift before the booking (the order of save and close). While
        // another session holds the shift, the waiting revert has not locked the booking yet.
        const DAY3 = '2026-10-16', SHIFT3 = uid(6);
        await sql(`insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${SHIFT3}','${ids.staff}','${ids.biz}','${ids.branch}','${DAY3}','${DAY3} 09:00+06')`);
        const c2 = await client();
        const b2 = await booking({ client: c2, start: `${DAY3} 10:00+06`, end: `${DAY3} 11:00+06` });
        const item2 = uid(8102);
        assert.equal((await attendance(b2)).promotion_applied, true);
        await saveOn(SHIFT3, ids.staff, DAY3, [{ clientId: item2, bookingId: b2, clientName: 'C2', serviceName: 'Service', serviceAmount: 0, consumablesAmount: 0 }]);
        assert.equal(await lineOf(item2), '700.00,700.00,300.00');
        const holder = sql(`begin; select 1 from staff_shifts where id='${SHIFT3}' for update; select pg_sleep(2); commit;`);
        await delay(400);
        const reverting = sql(`${asActor(ids.owner, 'service_role')} select revert_promotion_use('${ids.biz}','${ids.owner}','${b2}','Applied by mistake');`);
        await delay(600);
        assert.equal(last(await sql(`begin; select 'free' from bookings where id='${b2}' for update nowait; rollback;`)), 'free');
        await Promise.all([holder, reverting]);
        assert.equal(await applied(b2), null);
        assert.equal(await lineOf(item2), '1000.00,null,0.00');
        await off(p);
    }
    console.log('PASS S1 card vs promotion on one base: typed 1000 / catalog 2000 closes first try at 700; S2 revert locks the shift before the booking');

    // ---------------------------------------------------------------- S3, N10 plan gate on direct client writes
    {
        const live = await promo('first_visit_discount', { discount_percent: 10 });
        const expired = await promo('first_visit_discount', { discount_percent: 10 }, { valid_to: '2000-01-01' });
        const inactive = await promo('first_visit_discount', { discount_percent: 10 });
        await off(inactive);
        // A launched business whose plan lacks the feature; a client session (PostgREST) writes directly.
        const asClient = (statement, features = '{}') => sql(`begin;
            create or replace function private.business_effective_plan(p_biz uuid) returns table(launched boolean, plan_code text, status text,
                max_active_staff integer, max_branches integer, whatsapp_monthly_quota integer, features text[])
                language sql stable as $$ select true, 'start'::text, 'active'::text, 1, 1, 0, '${features}'::text[] $$;
            set local request.jwt.claims = '{"role":"authenticated"}';
            ${statement};
            rollback;`);
        const gated = /PLAN_FEATURE_REQUIRED:promotions/;
        await assert.rejects(asClient(`update branch_promotions set params='{"discount_percent":50}' where id='${live}'`), gated);
        await assert.rejects(asClient(`update branch_promotions set promotion_type='free_after_n_visits',params='{"visit_count":3}' where id='${live}'`), gated);
        await assert.rejects(asClient(`update branch_promotions set valid_to=null where id='${expired}'`), gated);
        await assert.rejects(asClient(`update branch_promotions set is_active=true where id='${inactive}'`), gated);
        await assert.rejects(asClient(`insert into branch_promotions(biz_id,branch_id,promotion_type,title_ru,params) values('${ids.biz}','${ids.branch}','first_visit_discount','New','{"discount_percent":5}')`), gated);
        // Texts, switching off, the dates of a promotion that is already live, an inactive row's params: allowed.
        await asClient(`update branch_promotions set title_ru='Renamed' where id='${live}'`);
        await asClient(`update branch_promotions set is_active=false where id='${live}'`);
        await asClient(`update branch_promotions set valid_to='2100-01-01' where id='${live}'`);
        await asClient(`update branch_promotions set valid_to='2001-01-01' where id='${expired}'`);
        await asClient(`update branch_promotions set params='{"discount_percent":50}' where id='${inactive}'`);
        // A plan with the feature: the same change passes.
        await asClient(`update branch_promotions set params='{"discount_percent":50}' where id='${live}'`, '{promotions}');
        await off(live); await off(expired);
    }
    console.log('PASS S3/N10 plan gate: type, params or reviving dates of an active promotion need the plan on direct writes');

    // ---------------------------------------------------------------- «Разделы»: the owner switches «Акции» off (20261231210000)
    {
        await offAll();
        const section = (on) => sql(`set role service_role; select set_business_section('${ids.biz}','promotions',${on},'${ids.owner}');`);
        const p = await promo('first_visit_discount', { discount_percent: 50 });
        const inB2 = await promo('first_visit_discount', { discount_percent: 50 }, { branch_id: BRANCH2 });
        const foreign = await promo('first_visit_discount', { discount_percent: 50 }, { biz_id: ids.otherBiz, branch_id: ids.otherBranch });
        const paused = await promo('first_visit_discount', { discount_percent: 40 }, { is_active: false });
        const start = '2100-03-01 10:00+06';
        const settled = async (b) => { await settle(b); return (await applied(b))?.promotion_id ?? null; };
        const obligations = async () => JSON.parse(await sql(`set role service_role; select business_section_obligations('${ids.biz}');`));
        const booked = (await obligations()).promotion_bookings;
        const promised = await booking({ client: await client(), start });
        const counts = await obligations();
        assert.equal(counts.promotions, 2);
        assert.equal(counts.promotion_bookings, booked + 1);
        const before = await sql(`select md5(string_agg(b::text,'|' order by id)) from bookings b where status<>'confirmed'`);
        await section(false);
        assert.equal(await sql(`select string_agg(id::text,',' order by id) from branch_promotions where is_active`), foreign, 'only this business');
        assert.equal(await sql(`select count(*) from promotion_section_stops`), '2', 'a paused one was not stopped by the section');
        assert.equal(await sql(`select md5(string_agg(b::text,'|' order by id)) from bookings b where status<>'confirmed'`), before, 'settled visits are untouched');
        // Nothing new for anyone, the service role included; texts and deleting stay possible.
        const off409 = /SECTION_OFF/;
        await assert.rejects(promo('first_visit_discount', { discount_percent: 5 }), off409);
        await assert.rejects(promo('first_visit_discount', { discount_percent: 5 }, { is_active: false }), off409);
        await assert.rejects(sql(`update branch_promotions set is_active=true where id='${p}'`), off409);
        await sql(`update branch_promotions set title_ru='Renamed' where id='${p}'`);
        assert.ok(await promo('first_visit_discount', { discount_percent: 5 }, { biz_id: ids.otherBiz, branch_id: ids.otherBranch }), 'another business goes on');
        // A visit booked before keeps the promised discount; one booked after does not get it.
        const late = await booking({ client: await client(), start });
        assert.equal(await settled(late), null);
        assert.equal(await settled(promised), p);
        const usedOn = await booking({ client: await client(), branch: BRANCH2, start });
        await sql(`update bookings set created_at=now()-interval '1 day' where id='${usedOn}'`);
        // On again: nothing starts by itself, the old visit still has its promise, and the owner may start one.
        await section(true);
        assert.equal(await sql(`select count(*) from branch_promotions where is_active and biz_id='${ids.biz}'`), '0');
        assert.equal(await settled(usedOn), inB2);
        await sql(`update branch_promotions set is_active=true where id='${paused}'`);
        const fresh = await booking({ client: await client(), start: '2100-03-02 10:00+06' });
        assert.equal(await settled(fresh), paused);
        await off(paused);

        // Race: a promotion started in an open transaction is waited for and then stopped by the switch; the other way
        // round the start waits for the switch and is refused.
        const holder = sql(`begin; insert into branch_promotions(id,biz_id,branch_id,promotion_type,title_ru,params) values('${uid(++n)}','${ids.biz}','${ids.branch}','first_visit_discount','Race','{"discount_percent":5}'); select pg_sleep(2); commit;`);
        await delay(800);
        await Promise.all([holder, section(false)]);
        assert.equal(await sql(`select count(*) from branch_promotions where is_active and biz_id='${ids.biz}'`), '0', 'stopped too');
        await section(true);
        const switching = sql(`begin; select set_business_section('${ids.biz}','promotions',false,'${ids.owner}'); select pg_sleep(2); commit;`);
        await delay(800);
        await Promise.all([switching, assert.rejects(sql(`update branch_promotions set is_active=true where id='${p}'`), off409)]);
        await section(true);

        // The owner starts it again and then ends it with its own switch: the discount of a visit booked before the section
        // was switched off does not come back. Edits of the stopped promotion and a refused start keep the promise.
        const keptClient = await client();
        const kept = await booking({ client: keptClient, start: '2100-03-03 10:00+06' });
        await sql(`update bookings set created_at=now()-interval '1 day' where id='${kept}'`);
        const promisedNow = () => sql(`select can_use_promotion('${keptClient}','${ids.branch}','${p}','${kept}')`);
        const marks = () => sql(`select count(*) from promotion_section_stops where promotion_id='${p}'`);
        assert.equal(await promisedNow(), 't');
        await sql(`update branch_promotions set is_active=false, title_ru='Edited' where id='${p}'`);
        await section(false);
        await assert.rejects(sql(`update branch_promotions set is_active=true where id='${p}'`), off409);
        await section(true);
        assert.deepEqual([await marks(), await promisedNow()], ['1', 't'], 'an edit, a refused start and the switch itself keep it');
        await sql(`update branch_promotions set is_active=true where id='${p}'`);
        assert.deepEqual([await marks(), await promisedNow()], ['0', 't'], 'started: offered to everybody');
        await sql(`update branch_promotions set is_active=false where id='${p}'`);
        assert.equal(await promisedNow(), 'f', 'ended by the owner');
        // Stopped with the section once more: a new promise.
        await sql(`update branch_promotions set is_active=true where id='${p}'`);
        await section(false);
        assert.deepEqual([await marks(), await promisedNow()], ['1', 't']);
        await section(true);
    }
    console.log('PASS sections: promotions off stops them, booked visits keep the discount, nothing new, on again starts nothing, a restart ends the promise');

    // ---------------------------------------------------------------- R6 public read
    {
        // The fixture has no booking catalog; a stub stands in for business_is_bookable and is dropped before
        // the parity check below.
        await sql(`create function public.business_is_bookable(p_biz_id uuid) returns boolean language sql stable as $$ select p_biz_id='${ids.biz}'::uuid $$;
            grant execute on function public.business_is_bookable(uuid) to anon, authenticated;
            grant select on public.branch_promotions to anon;`);
        await offAll();
        const visible = await promo('first_visit_discount', { discount_percent: 15 });
        const hidden = await promo('birthday_discount', { discount_percent: 15 });
        const otherBiz = await promo('first_visit_discount', { discount_percent: 15 }, { biz_id: ids.otherBiz, branch_id: ids.otherBranch });
        const ended = await promo('first_visit_discount', { discount_percent: 15 }, { valid_to: '2000-01-01' });
        const anon = await sql(`set role anon; select string_agg(id::text, ',' order by id) from branch_promotions;`);
        assert.equal(last(anon), visible);
        void hidden; void otherBiz; void ended;
        // The window is the business-local date: a promotion that ends "today" in Bishkek is still visible.
        await sql(`update branch_promotions set valid_to=(now() at time zone 'Asia/Bishkek')::date where id='${visible}'`);
        assert.equal(last(await sql(`set role anon; select count(*) from branch_promotions;`)), '1');
        await sql(`revoke select on public.branch_promotions from anon; drop function public.business_is_bookable(uuid);`);
    }
    console.log('PASS R6 public read: supported types, active, valid on the local date, bookable business only');

    await applyBookingPrices(sql);
    await assertLiveFunctions(sql, { suite: 'test-promotions-db.mjs' });
    console.log('PASS live function parity');
} finally {
    if (created) await docker(['rm', '-f', container]).catch(() => {});
}
