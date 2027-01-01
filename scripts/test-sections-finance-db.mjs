// Disposable Docker PostgreSQL only (synthetic finance fixture, lib/finance-transaction-fixture.mjs); no Supabase
// connection or credentials.
// node scripts/test-sections-finance-db.mjs
//
// «Финансы» switched off by the owner (20261231250000, docs/BUSINESS_SECTIONS.md):
//   - refused while a shift is open, a master (a dismissed one too) is owed money or a prepaid package has visits left;
//     a master who owes the business, promotions and discount cards do not stop it;
//   - off: no new or reopened shift, no edit of a closed one, no payout, no prepaid sale, for every role; cards are sold;
//   - the retry of a payout saved before the switch answers with that payout;
//   - off and on again leaves the ledger byte for byte the same;
//   - «Пришёл»: the visit's own active master, only while off and only for days since the switch, never «не пришёл»; managers as before;
//   - every period is kept: touching ones are one, the visits without amounts are counted, an empty press is left out, also one
//     across midnight; a package refund is money of the period;
//   - the switch waits for a shift, a payout and a sale in flight, and they wait for it.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, asActor } from './lib/finance-transaction-fixture.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, assertLiveFunctions } from './lib/live-schema.cjs';

const container = `kezek-sections-finance-test-${randomUUID()}`;
function docker(args, input = '', { both = false } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawn('docker', args, { windowsHide: true }); let out = '', err = '';
        p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', reject);
        p.on('close', (code) => (code === 0 ? resolve((both ? out + err : out).trim()) : reject(new Error(err || out || `exit ${code}`))));
        p.stdin.end(input);
    });
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (text) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-At'], text);
const last = (text) => text.split(/\r?\n/).pop();
const json = async (text) => JSON.parse(last(await sql(`${asActor()} ${text}`)));
const next = () => randomUUID();

const finance = (on, biz = ids.biz, actor = ids.owner) => json(`select set_business_section('${biz}','finance',${on},'${actor}');`);
const open = () => json(`select business_finance_obligations('${ids.biz}');`);
const OFF = /PT409: SECTION_OFF/, BUSY = /PT409: SECTION_FINANCE_OPEN/;
const today = `(now() at time zone 'Asia/Bishkek')::date`;
const master = async (active = true, user = null) => {
    const id = next();
    await sql(`insert into staff(id,biz_id,branch_id,user_id,full_name,is_active) values('${id}','${ids.biz}','${ids.branch}',${user ? `'${user}'` : 'null'},'Master ${id.slice(0, 4)}',${active})`);
    return id;
};
const openShift = (staff) => `select open_staff_shift_safe('${staff}','${ids.biz}','${ids.branch}',null,now());`;
const payout = (staff, amount, kind = 'payout', request = next()) => `select record_staff_payout('${ids.biz}','${ids.owner}','${staff}','${kind}',${amount},'cash','Synthetic reason',null,null,'${request}');`;
const closedShift = async (staff, share, day = `${today} - 3`) => {
    const id = next();
    await sql(`insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at,closed_at,status,total_amount,master_share,salon_share)
        values('${id}','${staff}','${ids.biz}','${ids.branch}',${day},now() - interval '3 days',now() - interval '3 days','closed',${share * 2},${share},${share})`);
    return id;
};
const visit = async ({ staff, client = null, start, status = 'confirmed' }) => {
    const id = next();
    await sql(`insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at,status)
        values('${id}','${ids.biz}','${ids.branch}','${staff}','${ids.service}',${client ? `'${client}'` : 'null'},${start},${start} + interval '30 minutes','${status}')`);
    return id;
};
const attend = (booking, actor, attended = true) => json(`select mark_booking_attendance_command('${booking}','${ids.biz}','${actor}',${attended});`);
const account = async () => { const id = next(); await sql(`insert into auth.users values('${id}')`); return id; };
const periods = (from, to, { actor = ids.owner, branch = null, staff = null } = {}) =>
    json(`select read_finance_off_periods('${ids.biz}','${actor}',${from},${to},${branch ? `'${branch}'` : 'null'},${staff ? `'${staff}'` : 'null'});`);
const at = (days, hour = 10) => `((${today} + ${days}) + time '${hour}:00') at time zone 'Asia/Bishkek'`;

let created = false;
try {
    await docker(['run', '--detach', '--rm', '--network', 'none', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]); created = true;
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
        try {
            if ((await docker(['logs', container], '', { both: true })).includes('PostgreSQL init process complete')) { await sql('select 1'); ready = true; }
        } catch { /* not up yet */ }
        if (!ready) await delay(500);
    }
    assert.ok(ready, 'PostgreSQL failed to start');
    await setupFinanceFixture(sql);
    // The fixture's own open shift, booking and package stay out of the way: each case makes its own.
    await sql(`delete from staff_shifts where id='${ids.shift}'; update bookings set status='cancelled' where id='${ids.booking}';`);

    // ---------------------------------------------------------------- grants
    for (const fn of ['public.business_finance_obligations(uuid)', 'public.read_finance_off_periods(uuid,uuid,date,date,uuid,uuid)']) {
        assert.equal(await sql(`select has_function_privilege('anon','${fn}','execute')::text||has_function_privilege('authenticated','${fn}','execute')||has_function_privilege('service_role','${fn}','execute')`), 'falsefalsetrue', fn);
    }
    assert.equal(await sql(`select relrowsecurity and not exists(select 1 from pg_policy p where p.polrelid=c.oid) from pg_class c where oid='public.business_finance_off_periods'::regclass`), 't');
    console.log('PASS grants, RLS on without policies');

    // «За всё время» of the master's own statistics asks from 2020; a business that never switched finance off has nothing to name.
    const ALL_TIME = `'2020-01-01'::date`;
    const never = { off_now: false, whole: false, periods: [] };
    assert.deepEqual(await periods(ALL_TIME, today), never, 'all time, never off');
    await assert.rejects(periods(ALL_TIME, today, { actor: ids.otherOwner }), /42501: FINANCE_FORBIDDEN/, 'the access is checked before the empty answer');
    await assert.rejects(periods(`${today} - 7306`, today), /22023: REPORT_SCOPE_OR_RANGE_INVALID/, 'more than twenty years');
    await assert.rejects(periods(today, `${today} - 1`), /22023: REPORT_SCOPE_OR_RANGE_INVALID/);

    // ---------------------------------------------------------------- refusals
    const working = await master();
    const dismissed = await master(false);
    await sql(`${asActor()} ${openShift(working)}`);
    let state = await open();
    assert.deepEqual([state.open_shifts.length, state.open_shifts[0].staff_id], [1, working]);
    await assert.rejects(finance(false), BUSY, 'an open shift');
    await sql(`update staff_shifts set status='closed', closed_at=now(), total_amount=1000, master_share=600, salon_share=400 where staff_id='${working}'`);
    await closedShift(dismissed, 250.5);
    state = await open();
    assert.deepEqual(state.debts.map((row) => [row.staff_id, row.amount, row.is_active]), [[working, 600, true], [dismissed, 250.5, false]], 'a dismissed master is owed too');
    await assert.rejects(finance(false), BUSY, 'debts');
    const savedPayout = next();
    await sql(`${asActor()} ${payout(working, 600, 'payout', savedPayout)} ${payout(dismissed, 300)}`);
    state = await open();
    assert.deepEqual([state.debts, state.advances.map((row) => [row.staff_id, row.amount])], [[], [[dismissed, 49.5]]], 'a master who owes the business does not stop it');
    const [cardPlan, prepaidPlan] = [next(), next()];
    await sql(`insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value,price) values
        ('${cardPlan}','${ids.biz}','Card',5,30,'percent',10,null),('${prepaidPlan}','${ids.biz}','Prepaid',5,30,'percent',100,2500)`);
    const client = await account();
    const sell = (plan, price, remaining = 5, key = next(), until = `${today} + 30`) => `insert into client_visit_packages(id,client_id,plan_id,remaining_visits,visits_total,valid_until,purchased_at,sale_price,payment_method,branch_id)
        values('${key}','${client}','${plan}',${remaining},5,${until},now() - interval '10 days',${price ?? 'null'},${price ? `'cash'` : 'null'},'${ids.branch}');`;
    await sql(sell(cardPlan, null));
    await sql(sell(prepaidPlan, 2500, 0));
    await sql(sell(prepaidPlan, 2500, 3, next(), `${today} - 1`));
    assert.equal((await open()).prepaid_packages, 0, 'a card, a used up and an expired package do not stop it');
    const prepaid = next();
    await sql(sell(prepaidPlan, 2500, 2, prepaid));
    state = await open();
    assert.deepEqual([state.prepaid_packages, state.prepaid_clients, state.prepaid_visits], [1, 1, 2]);
    await assert.rejects(finance(false), BUSY, 'a prepaid package with visits left');
    assert.equal(await sql(`select (select count(*) from business_sections where section='finance')||','||(select count(*) from business_finance_off_periods)`), '0,0', 'a refusal writes nothing');
    await sql(`update client_visit_packages set remaining_visits=0 where id='${prepaid}'`);
    const unfinished = await visit({ staff: working, start: at(-2) });
    assert.equal((await open()).unfinished_visits, 1, 'named as a warning');
    await assert.rejects(finance(false, ids.biz, ids.staffUser), /42501: SECTION_FORBIDDEN/);
    console.log('PASS refused for an open shift, a debt, a prepaid package; nothing else stops it');

    // ---------------------------------------------------------------- off: nothing new, and the ledger stays
    const ledger = () => sql(`select md5(concat((select string_agg(x::text,'|' order by id) from staff_shifts x where biz_id='${ids.biz}'),(select string_agg(x::text,'|' order by id) from staff_shift_items x),
        (select string_agg(x::text,'|' order by id) from staff_payouts x),(select string_agg(x::text,'|' order by id) from client_visit_packages x)))`);
    const before = await ledger();
    const off = await finance(false);
    assert.equal(off.is_on, false);
    assert.equal((await finance(false)).changed_at, off.changed_at, 'a repeated press changes nothing');
    assert.equal(await sql(`select count(*) from business_finance_off_periods where biz_id='${ids.biz}' and off_to is null`), '1');
    const other = await master();
    const closed = await sql(`select id from staff_shifts where staff_id='${working}'`);
    for (const [name, command] of Object.entries({
        'a shift': openShift(other),
        'a shift by saving its lines': `select save_staff_shift_command('${other}','${ids.biz}',null,'[]','${ids.owner}',true);`,
        'reopening': openShift(working),
        'hours': `update staff_shifts set hours_worked=5, master_share=900 where id='${closed}';`,
        'the guarantee': `update staff_shifts set guaranteed_amount=700 where id='${closed}';`,
        'the top-up': `update staff_shifts set topup_amount=100 where id='${closed}';`,
        'consumables': `update staff_shifts set consumables_amount=50 where id='${closed}';`,
        'tips': `update staff_shifts set tips_amount=50 where id='${closed}';`,
        'a payout': payout(working, 10),
        'a correction': payout(working, -10, 'correction'),
        'a prepaid package': sell(prepaidPlan, 2500),
    })) await assert.rejects(sql(`${asActor()} ${command}`), OFF, name);
    await assert.rejects(sql(openShift(other).replace('select', `set request.jwt.claim.sub='${ids.owner}'; set request.jwt.claim.role='service_role'; select`)), OFF, 'not even the database owner');
    const again = await json(payout(working, 600, 'payout', savedPayout));
    assert.deepEqual([again.replayed, again.amount], [true, 600], 'the retry of a saved payout gives that payout');
    await assert.rejects(sql(`${asActor()} ${payout(working, 601, 'payout', savedPayout)}`), /PT409: PAYOUT_REQUEST_CONFLICT/, 'another payout under the same id');
    // A shift that is open in spite of everything can still be closed, with the note the nightly close leaves on it.
    const left = next();
    await sql(`begin; alter table staff_shifts disable trigger enforce_finance_on_shift_insert;
        insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${left}','${other}','${ids.biz}','${ids.branch}',${today},now());
        alter table staff_shifts enable trigger enforce_finance_on_shift_insert;
        update staff_shifts set status='closed', closed_at=now(), total_amount=100, consumables_amount=5, tips_amount=10, guaranteed_amount=60, topup_amount=10, master_share=60, salon_share=45 where id='${left}';
        update staff_shifts set auto_closed=true where id='${left}'; rollback;`);
    assert.equal(await ledger(), before);
    await sql(`${asActor(ids.otherOwner)} select open_staff_shift_safe('${ids.otherStaff}','${ids.otherBiz}','${ids.otherBranch}',null,now());`);
    const card = next();
    await sql(sell(cardPlan, null, 5, card));
    await sql(`delete from client_visit_packages where id='${card}'`);
    console.log('PASS off: no shift, reopening, hours, payout and prepaid sale; another business and a discount card go on');

    // ---------------------------------------------------------------- «Пришёл» by the master
    const masterUser = await account();
    const own = await master(true, masterUser);
    const mine = await visit({ staff: own, start: at(0, 0) });
    const alien = await visit({ staff: working, start: at(0, 0) });
    const future = await visit({ staff: own, start: at(1) });
    const cancelled = await visit({ staff: own, start: at(0, 0), status: 'cancelled' });
    const earlier = await visit({ staff: own, start: at(-1, 23) });
    const FORBIDDEN = /42501: BOOKING_FORBIDDEN/;
    await assert.rejects(attend(alien, masterUser), FORBIDDEN, 'somebody else’s visit');
    await assert.rejects(attend(mine, masterUser, false), FORBIDDEN, '«не пришёл» is not the master’s');
    await assert.rejects(attend(future, masterUser), /22023: BOOKING_NOT_IN_PAST/);
    await assert.rejects(attend(cancelled, masterUser), /PT409: BOOKING_FINANCIAL_REVIEW_REQUIRED/, 'a cancelled visit stays cancelled');
    await assert.rejects(attend(earlier, masterUser), /PT409: ATTENDANCE_BEFORE_FINANCE_OFF/, 'the evening before the switch: a day with sums');
    assert.equal((await attend(earlier, ids.owner)).status, 'paid', 'a manager finishes it');
    assert.equal((await attend(mine, masterUser)).status, 'paid');
    assert.equal((await attend(mine, masterUser)).status, 'paid', 'a repeated press answers the same');
    await sql(`update staff set is_active=false where id='${own}'`);
    const late = await visit({ staff: own, start: at(0, 0) });
    await assert.rejects(attend(late, masterUser), FORBIDDEN, 'a dismissed master');
    await sql(`update staff set is_active=true where id='${own}'`);
    assert.equal((await attend(late, ids.owner, false)).status, 'no_show', 'a manager as before');
    await assert.rejects(sql(`set role authenticated; select mark_booking_attendance_command('${mine}','${ids.biz}','${masterUser}',true);`), /permission denied/);
    console.log('PASS «Пришёл»: the own past visit only, no «не пришёл», not for a dismissed master');

    // ---------------------------------------------------------------- the period without amounts
    let read = await periods(`${today} - 5`, today);
    assert.equal(read.off_now, true);
    assert.equal(read.whole, false);
    assert.deepEqual(read.periods.map((p) => [p.to, p.visits, p.package_visits]), [[null, 1, 0]], 'off now: no last day yet, one visit without an amount');
    assert.equal((await periods(today, today)).whole, false, 'the day of the switch has a shift and payouts made before it: there are sums');
    assert.equal((await periods(today, today, { staff: own })).whole, true, 'nothing was recorded for this master');
    read = await periods(ALL_TIME, today, { actor: masterUser, staff: own });
    assert.deepEqual([read.off_now, read.whole, read.periods.map((p) => [p.to, p.visits])], [true, false, [[null, 1]]], 'all time of a master, off now');
    // A prepaid visit returned and used again while off: its money is named, not lost.
    const refunded = await visit({ staff: own, client, start: at(0, 1) });
    await sql(`insert into client_visit_package_uses(client_visit_package_id,booking_id,visit_amount) values('${prepaid}','${refunded}',500); update bookings set status='paid' where id='${refunded}'`);
    read = await periods(today, today);
    assert.deepEqual([read.periods[0].visits, read.periods[0].package_visits, read.periods[0].package_amount], [2, 1, 500]);
    assert.equal((await periods(today, today, { actor: masterUser, staff: own })).periods[0].visits, 2, 'a master reads his own');
    assert.equal((await periods(today, today, { staff: working })).periods[0].visits, 0);
    await assert.rejects(periods(today, today, { actor: masterUser, staff: working }), /42501: FINANCE_FORBIDDEN/);
    await assert.rejects(periods(today, today, { actor: masterUser }), /42501: FINANCE_FORBIDDEN/);
    await assert.rejects(periods(today, today, { actor: ids.otherOwner }), /42501: FINANCE_FORBIDDEN/);
    // On again: everything is where it was, the same day can be entered.
    await finance(true);
    assert.equal(await ledger(), before, 'off and on again: the ledger is the same');
    assert.equal(await sql(`select count(*) from business_finance_off_periods where biz_id='${ids.biz}' and off_to is null`), '0');
    await assert.rejects(attend(unfinished, masterUser), FORBIDDEN);
    const ownLate = await visit({ staff: own, start: at(0, 2) });
    await assert.rejects(attend(ownLate, masterUser), /PT409: ATTENDANCE_NEEDS_SHIFT/, 'with finance on the master finishes visits in the shift');
    assert.equal((await periods(today, today)).periods.length, 1, 'a closed period with visits stays named');
    // Touching periods are one; a press with nothing inside is left out.
    await sql(`delete from business_finance_off_periods; insert into business_finance_off_periods(biz_id,off_from,off_to) values
        ('${ids.biz}',${at(-30)},${at(-28)}),('${ids.biz}',${at(-28, 12)},${at(-25)}),('${ids.biz}',${at(-24)},${at(-22)}),('${ids.biz}',${at(-10)},${at(-10, 11)})`);
    read = await periods(`${today} - 40`, today);
    assert.equal(read.periods.length, 1);
    assert.equal(await sql(`select ${today} - '${read.periods[0].from}'::date||','||(${today} - '${read.periods[0].to}'::date)`), '30,22');
    assert.equal((await periods(`${today} - 29`, `${today} - 23`)).whole, true);
    assert.equal((await periods(`${today} - 20`, `${today} - 15`)).periods.length, 0);
    read = await periods(ALL_TIME, today);
    assert.deepEqual([read.off_now, read.whole, read.periods.length], [false, false, 1], 'all time, a period in the past');
    // Off for seconds across midnight: no whole day, nothing to name, and the long period next to it keeps its last day.
    const across = (days) => `('${ids.biz}',${at(days, 0)} - interval '5 seconds',${at(days, 0)} + interval '5 seconds')`;
    await sql(`insert into business_finance_off_periods(biz_id,off_from,off_to) values ${across(-12)},${across(-20)}`);
    read = await periods(`${today} - 40`, today);
    assert.deepEqual([read.periods.length, await sql(`select ${today} - '${read.periods[0].to}'::date`)], [1, '22'], 'seconds across midnight');
    const lost = await visit({ staff: own, start: at(-13), status: 'paid' });
    read = await periods(`${today} - 14`, `${today} - 11`);
    assert.deepEqual([read.whole, read.periods.map((p) => p.visits)], [false, [1]], 'with a visit without an amount it is named');
    assert.deepEqual((await periods(`${today} - 14`, `${today} - 11`, { staff: working })).periods, [], 'but not to a master who lost nothing');
    await sql(`delete from bookings where id='${lost}'; insert into business_finance_off_periods(biz_id,off_from,off_to) values ('${ids.biz}',${at(-35, 0)},${at(-34, 0)})`);
    read = await periods(`${today} - 36`, `${today} - 32`);
    assert.equal(await sql(`select ${today} - '${read.periods[0].from}'::date||','||(${today} - '${read.periods[0].to}'::date)`), '35,35', 'one whole day, up to its midnight');
    // A refund is allowed while off: then the range has sums.
    const dates = [`${today} - 29`, `${today} - 23`];
    const refund = (amount) => sql(`update client_visit_packages set purchased_at=${at(-60)}, cancelled_at=${at(-26)}, cancelled_by='${ids.owner}', cancel_reason='Synthetic', refund_amount=${amount} where id='${prepaid}'`);
    await refund(0);
    assert.equal((await periods(...dates)).whole, true, 'cancelled without money back');
    await refund(2500);
    assert.equal((await periods(...dates)).whole, false, 'a refund of the period');
    assert.equal((await periods(...dates, { staff: own })).whole, true, 'it is not the master’s money');
    assert.equal((await periods(`${today} - 29`, `${today} - 27`)).whole, true, 'the days before the refund');
    console.log('PASS periods: named with their visits and package money, merged, for a manager and the master himself');

    // ---------------------------------------------------------------- races
    const held = (body) => sql(`${asActor()} begin; ${body} select pg_sleep(2); commit;`);
    await sql(`delete from business_finance_off_periods`);
    const racer = await master();
    for (const [name, command] of [['a shift', openShift(racer)], ['a sale', sell(prepaidPlan, 2500, 5, next())], ['an advance', payout(racer, 100, 'advance')]]) {
        const flight = held(command);
        await delay(800);
        const started = Date.now();
        // A shift and a prepaid sale in flight are counted; an advance only makes the master owe.
        if (name === 'an advance') await finance(false);
        else await assert.rejects(finance(false), BUSY, name);
        assert.ok(Date.now() - started > 500, `the switch waited for ${name}`);
        await flight;
        await sql(`delete from staff_shifts where staff_id='${racer}'; update client_visit_packages set remaining_visits=0 where sale_price is not null`);
    }
    await finance(true);
    const switching = sql(`${asActor()} begin; select set_business_section('${ids.biz}','finance',false,'${ids.owner}'); select pg_sleep(2); commit;`);
    await delay(800);
    await Promise.all([switching, assert.rejects(sql(`${asActor()} ${openShift(racer)}`), OFF), assert.rejects(sql(`${asActor()} ${payout(racer, 5)}`), OFF)]);
    console.log('PASS races: the switch and a shift, a sale, a payout wait for each other');

    await applyBookingPrices(sql);
    await assertLiveFunctions(sql, { suite: 'test-sections-finance-db.mjs' });
    console.log('PASS live function parity');
} finally {
    if (created) await docker(['rm', '-f', container]).catch(() => {});
}
