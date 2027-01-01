// Disposable Docker PostgreSQL only (synthetic finance fixture, lib/finance-transaction-fixture.mjs); no Supabase
// connection or credentials.
// node scripts/test-gift-certificates-db.mjs
//
// Gift certificates on a sum (20261231930000, docs/GIFT_CERTIFICATES.md):
//   - who may sell, look and use; a repeated press sells once; codes cannot be guessed and are read from paper;
//   - in parts, over several visits; a service dearer than the remainder leaves the rest to the client's own method;
//   - the part follows a new price of the line by itself, and a save that knows nothing of certificates keeps it;
//   - turnover and the master's share are of the full price; the cash report counts the sale on its day and not the visit again;
//   - a prepaid package goes first, tips are never paid with a certificate, materials are;
//   - a line that leaves the shift gives its part back; two masters cannot spend the same money;
//   - expired, cancelled, empty, another business's, sold later: refused; extend, reissue, cancel with a refund;
//   - sections: no sale while off; «Финансы» stay on while a valid certificate has money left;
//   - every refusal is 42501, P0002, 22023 or PT409.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, asActor } from './lib/finance-transaction-fixture.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, assertLiveFunctions } from './lib/live-schema.cjs';

const container = `kezek-gift-certificates-test-${randomUUID()}`;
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
const json = async (text, actor) => JSON.parse(last(await sql(`${asActor(actor)} ${text}`)));
const next = () => randomUUID();
const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replaceAll("'", "''")}'`);
const today = `(now() at time zone 'Asia/Bishkek')::date`;

const sell = async (amount, { method = 'cash', biz = ids.biz, actor = ids.owner, to = 'Айгуль', from = 'Нурлан', request = next(), branch = null } = {}) =>
    json(`select sell_gift_certificate('${biz}','${actor}',${amount},'${method}',${q(branch)},${q(to)},${q(from)},'${request}');`);
const sold = async (...args) => (await sell(...args)).certificate;
const master = async () => {
    const staff = next(), user = next(), shift = next();
    await sql(`insert into auth.users values('${user}'); insert into staff(id,biz_id,branch_id,user_id,full_name) values('${staff}','${ids.biz}','${ids.branch}','${user}','Master ${staff.slice(0, 4)}');
        insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${shift}','${staff}','${ids.biz}','${ids.branch}',${today},now() - interval '1 minute');`);
    return { staff, user, shift };
};
const revision = (m) => sql(`select ledger_revision from staff_shifts where id='${m.shift}'`).then(Number);
const save = async (m, items) => json(`select save_staff_shift_command('${m.staff}','${ids.biz}',${today},${q(JSON.stringify(items))}::jsonb,'${ids.owner}',false,${await revision(m)},'${m.shift}');`);
const line = async (m, amount, extra = {}) => { const id = next(); await save(m, [...await rows(m), { clientId: id, clientName: 'Guest', serviceName: 'Cut', serviceAmount: amount, ...extra }]); return id; };
const rows = async (m) => JSON.parse(await sql(`select coalesce(jsonb_agg(jsonb_build_object('id',id,'clientName',client_name,'serviceName',service_name,'serviceAmount',service_amount,
    'consumablesAmount',consumables_amount,'tipAmount',tip_amount,'paymentMethod',payment_method,'bookingId',booking_id) order by created_at),'[]') from staff_shift_items where shift_id='${m.shift}'`));
const use = async (m, item, code, { actor = m.user, rev } = {}) =>
    json(`select set_shift_line_certificate('${ids.biz}','${m.staff}','${actor}','${item}',${q(code)},${rev ?? await revision(m)});`);
const part = (item) => sql(`select certificate_amount::int from staff_shift_items where id='${item}'`).then(Number);
const card = (c, actor = ids.owner) => json(`select read_gift_certificate('${ids.biz}','${actor}','${c.id}');`);
const page = async (code, actor = null) => { const t = last(await sql(`${asActor()} select coalesce(read_gift_certificate_page(${q(code)},${q(actor)})::text,'null');`)); return JSON.parse(t); };
const cash = async () => (await json(`select read_daily_cash_report('${ids.biz}','${ids.owner}',${today});`)).branches.find((b) => b.branchId === ids.branch);
const finance = (from = today, to = today) => json(`select read_gift_certificate_finance('${ids.biz}','${ids.owner}',${from},${to});`);
const cancel = (c, refund, { version = c.version, reason = 'Передумали' } = {}) => json(`select cancel_gift_certificate('${ids.biz}','${ids.owner}','${c.id}',${version},${q(reason)},${refund});`);
const extend = (c, until, version = c.version) => json(`select extend_gift_certificate('${ids.biz}','${ids.owner}','${c.id}',${version},${until});`);
const reissue = (c, version = c.version) => json(`select reissue_gift_certificate('${ids.biz}','${ids.owner}','${c.id}',${version});`);
const section = (name, on) => json(`select set_business_section('${ids.biz}','${name}',${on},'${ids.owner}');`);
const closeShift = (m) => sql(`update staff_shifts set status='closed', closed_at=now() where id='${m.shift}'`);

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
    await sql(`alter table businesses add column if not exists slug text; update businesses set slug='synthetic-a' where id='${ids.biz}';
        delete from staff_shifts where id='${ids.shift}'; update bookings set status='cancelled' where id='${ids.booking}'; delete from client_visit_packages where id='${ids.pack}';
        insert into branches(id,biz_id,name) values('d0000000-0000-4000-8000-000000000009','${ids.otherBiz}','Extra');`);

    // ---------------------------------------------------------------- who may what
    const fns = (await sql(`select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname ~ 'certificate' order by 1`)).split(/\r?\n/);
    assert.equal(fns.length, 17, fns.join('\n'));
    for (const fn of fns) {
        assert.equal(await sql(`select has_function_privilege('anon','${fn}','execute')::text||has_function_privilege('authenticated','${fn}','execute')||has_function_privilege('service_role','${fn}','execute')`),
            `falsefalse${!fn.startsWith('private.')}`, fn);
    }
    assert.equal(await sql(`select bool_and(relrowsecurity and not exists(select 1 from pg_policy p where p.polrelid=c.oid)) from pg_class c where relname in ('gift_certificates','gift_certificate_events')`), 't');
    for (const actor of [ids.staffUser, ids.otherOwner, ids.client]) await assert.rejects(sell(1000, { actor }), /42501: FINANCE_FORBIDDEN/);
    console.log('PASS grants, RLS without policies, only the owner sells');

    // ---------------------------------------------------------------- the sale
    const request = next();
    const first = await sell(2000, { request });
    assert.deepEqual([first.replayed, first.certificate.amount, first.certificate.left, first.certificate.state, first.certificate.branchId], [false, 2000, 2000, 'active', ids.branch]);
    assert.match(first.certificate.code, /^[0-9A-HJKMNP-TV-Z]{12}$/);
    assert.equal(await sql(`select '${first.certificate.validUntil}'::date = (${today} + interval '1 year')::date`), 't', 'a year');
    const again = await sell(2000, { request });
    assert.deepEqual([again.replayed, again.certificate.id], [true, first.certificate.id]);
    await assert.rejects(sell(3000, { request }), /PT409: CERTIFICATE_REQUEST_REUSED/);
    await assert.rejects(sell(2000, { request, biz: ids.otherBiz, actor: ids.otherOwner, branch: ids.otherBranch }), /PT409: CERTIFICATE_REQUEST_REUSED/, 'a key of another business gives nothing away');
    const twice = next();
    const pair = await Promise.all([sell(500, { request: twice }), sell(500, { request: twice })]);
    assert.equal(pair[0].certificate.id, pair[1].certificate.id, 'two presses at once');
    await cancel(pair[0].certificate, 500);
    for (const bad of ['0', '-5', '10.5', '1000001', "'NaN'"]) await assert.rejects(sell(bad), /22023: CERTIFICATE_SALE_INVALID/, bad);
    await assert.rejects(sell(1000, { method: 'package' }), /22023: CERTIFICATE_SALE_INVALID/);
    await assert.rejects(sell(1000, { to: 'x'.repeat(81) }), /22023: CERTIFICATE_SALE_INVALID/);
    await assert.rejects(sell(1000, { branch: ids.otherBranch }), /22023: CERTIFICATE_BRANCH_INVALID/);
    await assert.rejects(sell(1000, { biz: ids.otherBiz, actor: ids.otherOwner }), /22023: CERTIFICATE_BRANCH_REQUIRED/, 'two branches: whose cash?');
    assert.equal(await sql(`select count(distinct c) from (select private.new_gift_certificate_code() c from generate_series(1,5000)) x`), '5000');
    console.log('PASS the sale: a year, one press one certificate, wrong sums and branches');

    // ---------------------------------------------------------------- in parts
    const gift = first.certificate;
    const m = await master();
    const cut = await line(m, 700, { tipAmount: 50 });
    const typed = `${gift.code.slice(0, 4)}-${gift.code.slice(4, 8).toLowerCase()} ${gift.code.slice(8)}`.replace(/0/, 'o').replace(/1/, 'l');
    let used = await use(m, cut, typed);
    assert.deepEqual([used.certificateAmount, used.left], [700, 1300], 'the whole price, tips aside');
    assert.equal(used.revision, await revision(m), 'the screen goes on with this revision');
    const saved = await save(m, (await rows(m)).map((r) => ({ ...r, serviceAmount: 900 })));
    assert.equal(saved.items[0].certificateAmount, 900, 'the save tells the screen');
    assert.equal(await part(cut), 900, 'follows the new price; the save knew nothing');
    await save(m, (await rows(m)).map((r) => ({ ...r, consumablesAmount: 100 })));
    assert.equal(await part(cut), 1000, 'materials too');
    const colour = await line(m, 2500, { paymentMethod: 'card' });
    used = await use(m, colour, gift.code);
    assert.deepEqual([used.certificateAmount, used.left], [1000, 0], 'the rest is the card');
    const third = await line(m, 300);
    await assert.rejects(use(m, third, gift.code), /PT409: CERTIFICATE_EMPTY/);
    assert.equal((await page(gift.code)).state, 'used');
    // The day: 2000 sold in cash, 500 sold and returned. Lines: 900+100+50 tips (certificate 1000), 2500 card (certificate 1000), 300 cash.
    let day = await cash();
    assert.deepEqual([day.cash, day.card, day.certificateAmount, day.certificateSalesCash, day.certificateRefundsCash, day.expectedCash, day.tips], [300, 1500, 2000, 2500, 500, 2300, 50]);
    assert.equal(await sql(`select total_amount::int||','||master_share::int from staff_shifts where id='${m.shift}'`), `3700,${3700 * 0.6}`, 'turnover and the share of the full price');
    // Shrinking one line frees money; the other one, already settled with the guest, does not change by itself.
    await save(m, (await rows(m)).map((r) => (r.id === cut ? { ...r, serviceAmount: 400 } : r)));
    assert.deepEqual([await part(cut), await part(colour)], [500, 1000], 'a line that did not change keeps its part');
    used = await use(m, colour, null);
    assert.deepEqual([used.certificateId, used.certificateAmount, used.left], [null, 0, null]);
    assert.equal((await card(gift)).left, 1500);
    await save(m, (await rows(m)).filter((r) => r.id !== cut));
    assert.equal((await card(gift)).left, 2000, 'a deleted line gives its part back');
    const journal = (await card(gift)).events;
    assert.equal(journal.filter((e) => e.kind === 'line').reduce((s, e) => s + e.amount, 0), 0, 'the journal keeps every step');
    assert.ok(journal.length >= 8);
    console.log('PASS in parts, follows the price, back with the line, cash and shares');

    // ---------------------------------------------------------------- refusals at the visit
    const item = third;
    const stranger = await master();
    await assert.rejects(use(m, item, gift.code, { actor: stranger.user }), /42501: FINANCE_FORBIDDEN/, 'another master');
    await assert.rejects(use(stranger, item, gift.code), /PT409: SHIFT_STALE/, 'a line of somebody else');
    await assert.rejects(use(m, item, gift.code, { rev: 1 }), /PT409: SHIFT_STALE/);
    await assert.rejects(use(m, item, 'ZZZZZZZZZZZZ'), /P0002: CERTIFICATE_NOT_FOUND/);
    const foreign = await sold(1000, { biz: ids.otherBiz, actor: ids.otherOwner, branch: ids.otherBranch });
    await assert.rejects(use(m, item, foreign.code), /P0002: CERTIFICATE_NOT_FOUND/, 'another business looks like none');
    await assert.rejects(sql(`${asActor()} update staff_shift_items set certificate_id='${foreign.id}' where id='${item}'`), /PT409: CERTIFICATE_NOT_FOUND/, 'whoever writes');
    await sql(`update gift_certificates set valid_until=${today} - 1 where id='${gift.id}'`);
    await assert.rejects(use(m, item, gift.code), /PT409: CERTIFICATE_EXPIRED/);
    assert.equal((await page(gift.code)).state, 'expired');
    await sql(`update gift_certificates set valid_until=${today} where id='${gift.id}'`);
    await use(m, item, gift.code);
    await use(m, item, null);
    await sql(`update gift_certificates set sold_at=now() + interval '1 day' where id='${gift.id}'`);
    await assert.rejects(use(m, item, gift.code), /PT409: CERTIFICATE_SOLD_LATER/);
    await sql(`update gift_certificates set sold_at=now() where id='${gift.id}'`);
    console.log('PASS refusals: people, codes, dates');

    // ---------------------------------------------------------------- extend, reissue, cancel
    let g = await card(gift);
    await assert.rejects(extend(g, `${today}`), /22023: CERTIFICATE_DATE_INVALID/, 'only longer');
    await assert.rejects(extend(g, `${today} + 1831`), /22023: CERTIFICATE_DATE_INVALID/);
    g = await extend(g, `${today} + 30`);
    await assert.rejects(extend(g, `${today} + 60`, g.version - 1), /PT409: CERTIFICATE_STALE/, 'pressed twice');
    const old = g.code;
    g = await reissue(g);
    assert.notEqual(g.code, old);
    assert.equal(await page(old), null, 'the lost one stops at once');
    await assert.rejects(use(m, item, old), /P0002: CERTIFICATE_NOT_FOUND/);
    await use(m, item, g.code);
    await assert.rejects(cancel(g, 1700), /PT409: CERTIFICATE_IN_OPEN_SHIFT/);
    await closeShift(m);
    await assert.rejects(cancel(g, 2000), /PT409: CERTIFICATE_STALE/, 'another remainder than the owner saw');
    await assert.rejects(cancel(g, 1700, { reason: ' ' }), /22023: CERTIFICATE_REASON_REQUIRED/);
    g = await cancel(g, 1700);
    assert.deepEqual([g.state, g.refundAmount, g.left, g.used], ['cancelled', 1700, 0, 300]);
    for (const act of [() => cancel(g, 0), () => extend(g, `${today} + 90`), () => reissue(g)]) await assert.rejects(act(), /PT409: CERTIFICATE_CANCELLED/);
    // The owner corrects the closed visit to «Не пришёл»: this part was not paid out, it has nowhere to go.
    await assert.rejects(sql(`${asActor()} update staff_shifts set status='open' where id='${m.shift}'; delete from staff_shift_items where id='${item}'`), /PT409: CERTIFICATE_CANCELLED/);
    await assert.rejects(sql(`${asActor()} update staff_shifts set status='open' where id='${m.shift}'; update staff_shift_items set certificate_id=null where id='${item}'`), /PT409: CERTIFICATE_CANCELLED/, 'nor is it taken off');
    // A line that returns to its shift does not stop at a certificate that cannot pay any more.
    await sql(`${asActor()} insert into staff_shift_items(shift_id,service_amount,certificate_id,certificate_amount) values('${stranger.shift}',400,'${g.id}',400)`);
    assert.equal(await sql(`select (certificate_id is null)::text||certificate_amount::int from staff_shift_items where shift_id='${stranger.shift}'`), 'true0');
    await sql(`${asActor()} delete from staff_shift_items where shift_id='${stranger.shift}'`);
    console.log('PASS extend, reissue, cancel with the remainder');

    // ---------------------------------------------------------------- a prepaid package first
    const packed = await sold(1000);
    const pk = next();
    await sql(`${asActor()} insert into staff_shift_items(id,shift_id,service_amount,package_amount,consumables_amount,payment_method) values('${pk}','${stranger.shift}',900,600,50,'cash')`);
    assert.equal((await use(stranger, pk, packed.code)).certificateAmount, 350);
    await sql(`${asActor()} update staff_shift_items set payment_method='package',package_amount=900 where id='${pk}'`);
    assert.equal(await part(pk), 50, 'a visit paid by the package: only the materials');
    await sql(`${asActor()} delete from staff_shift_items where id='${pk}'`);

    // ---------------------------------------------------------------- two masters, one certificate
    const a = await master(), b = await master();
    const [la, lb] = [await line(a, 800), await line(b, 800)];
    const [ra, rb] = [await revision(a), await revision(b)];
    const both = await Promise.all([use(a, la, packed.code, { rev: ra }), use(b, lb, packed.code, { rev: rb })]);
    assert.deepEqual(both.map((r) => r.certificateAmount).sort((x, y) => x - y), [200, 800], 'never more than it holds');
    console.log('PASS the package first, two masters at once');

    // ---------------------------------------------------------------- lists, finance, sections
    const list = (args = '') => json(`select list_gift_certificates('${ids.biz}','${ids.owner}'${args});`);
    const live = await sold(3000, { method: 'transfer', to: 'Бакыт', from: null });
    let found = await list();
    assert.deepEqual([found.items.map((c) => c.id), found.owed, found.active, found.hasMore], [[live.id], 3000, 1, false]);
    assert.deepEqual((await list(',true')).items.map((c) => c.state).sort(), ['cancelled', 'cancelled', 'used']);
    assert.equal((await list(`,false,'бакы'`)).items.length, 1);
    assert.equal((await list(`,false,'${live.code.slice(4, 8)}'`)).items.length, 1);
    assert.equal((await list(`,false,'никто'`)).items.length, 0);
    const page1 = await list(',true,null,null,null,2');
    assert.deepEqual([page1.items.length, page1.hasMore], [2, true]);
    const tail = page1.items[1];
    assert.equal((await list(`,true,null,'${tail.soldAt}','${tail.id}',2`)).items.length, 1);
    await assert.rejects(json(`select list_gift_certificates('${ids.biz}','${ids.staffUser}');`), /42501: FINANCE_FORBIDDEN/);
    const money = await finance();
    assert.deepEqual([money.sales.total, money.sales.cash, money.sales.transfer, money.refunds.total, money.used.total, money.advanceRemaining, money.advanceCertificates, money.expiredUnused],
        [6500, 3500, 3000, 2200, 1300, 3000, 1, 0]);
    // Sold in one branch, spent in another: «Потрачено у вас» goes where the guest came.
    const south = next();
    await sql(`insert into branches(id,biz_id,name) values('${south}','${ids.biz}','South'); update staff_shifts set branch_id='${south}' where id='${a.shift}'`);
    const inBranch = (id) => json(`select read_gift_certificate_finance('${ids.biz}','${ids.owner}',${today},${today},'${id}');`);
    const [north, other] = [await inBranch(ids.branch), await inBranch(south)];
    assert.deepEqual([other.used.total, other.sales.total, north.used.total, north.sales.total], [await part(la), 0, 1300 - await part(la), 6500]);
    await sql(`update staff_shifts set branch_id='${ids.branch}' where id='${a.shift}'; delete from branches where id='${south}'`);
    assert.equal((await finance(`${today} - 5`, `${today} - 1`)).advanceRemaining, 0, 'as it was then');
    for (const s of [a, b]) await closeShift(s);
    await sql(`update staff_shifts set status='closed', master_share=0 where status='open' and biz_id='${ids.biz}'; update staff_shifts set master_share=0 where biz_id='${ids.biz}'`);
    await assert.rejects(section('finance', false), /PT409: SECTION_FINANCE_OPEN/, 'money is owed to a guest');
    await section('gift_certificates', false);
    await assert.rejects(sell(1000), /PT409: SECTION_OFF/);
    assert.equal((await json(`select business_section_obligations('${ids.biz}');`)).certificates, 1);
    await cancel(live, 3000);
    await section('finance', false);
    await section('gift_certificates', true);
    await assert.rejects(sell(1000), /PT409: SECTION_OFF/, 'no finance, no sale');
    await section('finance', true);
    console.log('PASS lists, the advance, sections');

    // ---------------------------------------------------------------- the page
    const shown = await page(packed.code, a.user);
    assert.deepEqual([shown.bizSlug, shown.staffId, shown.manager, shown.recipientName], ['synthetic-a', a.staff, false, 'Айгуль']);
    assert.deepEqual(Object.keys(await page(packed.code)).sort(), ['amount', 'bizId', 'bizName', 'bizSlug', 'code', 'giverName', 'left', 'manager', 'recipientName', 'staffId', 'state', 'used', 'validUntil']);
    assert.equal((await page(packed.code, ids.owner)).manager, true);
    assert.equal(await page(''), null);

    await applyBookingPrices(sql);
    await assertLiveFunctions(sql, { suite: 'test-gift-certificates-db.mjs' });
    console.log('PASS the page, live function parity');
} finally {
    if (created) await docker(['rm', '-f', container]).catch(() => {});
}
