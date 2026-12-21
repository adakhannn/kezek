// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-supplies-db.mjs
//
// 20261225090000_supplies + 20261225090100_supplies_rpcs (supplies CONTRACT §2, §5, §8; ARCH_REVIEW B1-B6,
// I1-I12) on the explicit-schedule fixture (businesses, branches, staff, assignments, roles), with the
// foreign keys production has. private.supply_now() reads a test clock (stubbed below) so the suite can walk
// the reminders in Asia/Bishkek; today is 2099-03-10 unless a step moves it.
//   - grants: tables and RPCs service role only, RLS on without policies, the log append-only, helpers private;
//   - scoping: a branch or item of another business is not found, a master of another branch or business,
//     an inactive or foreign card and a non-manager in manager mode are forbidden, the master's branches are
//     the home branch and assignments valid today (business time zone);
//   - the board never writes (synthetic round) and never carries phone numbers or e-mails;
//   - every refusal: duplicate (ё/е, spaces, case), limit 200, add disabled (every master write), round done,
//     branch inactive, not pending, date past, empty, not shopping; invalid input;
//   - «Тоже нужно»: requesters, urgency max, a repeat is a no-op; masters' status rule (own pending <-> removed);
//   - op ids: a replay writes nothing (also after finish), the same id on another item is invalid;
//   - finish: one item per name (pending kept over not_found), urgency max, requesters merged, sources carried,
//     retried finish = repeat, start/stop of a done round = round done;
//   - concurrency: one current round under concurrent first writes, two finishers carry exactly once, an add
//     during a finish lands in the new round (never lost in the done one), the same op id twice at once;
//   - items_out batching (one pending row per branch, +1 h after the last sent, quiet hours), reminders at
//     18:00 the day before (masters only while staff_can_add, managers excluded), overdue from 10:00 after
//     the date, once per date; inactive branch and notify_reminders off skipped; outbox claim/finish;
//   - FK cascades on staff, branch and business delete; tenant guards.
import assert from 'node:assert/strict';
import { applyMigrationFunctionsWhereExist, assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, migration, id, biz, branch as B1, branch2 as B2, owner, other } from './lib/explicit-schedule-fixture.mjs';

const B3 = id(7);
const MA = id(30), MB = id(31), MC = id(32), MX = id(33);
const user = (n) => id(100 + n);
const U = { MA: user(30), MB: user(31), MC: user(32), MX: user(33) };
const ADMIN = id(140);
const BIZ2 = id(90), B21 = id(91), M21 = id(92), U21 = user(92), OWNER2 = id(94);
const OP = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PHONE = '+996555000111';
const EMAIL = 'leak@example.test';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await withSchedulePostgres('kezek-supplies', async (sql) => {
    await setupScheduleFixture(sql);
    await sql(`
alter table branches add column name text;
alter table staff add column full_name text;
update branches set name = case id when '${B1}' then 'Центр' else 'Восток' end;
update staff set full_name = 'Мастер 0';
alter table branches add constraint branches_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff add constraint staff_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff add constraint staff_branch_id_fkey foreign key (branch_id) references branches(id) on delete cascade;
alter table staff_branch_assignments add constraint staff_branch_assignments_staff_id_fkey foreign key (staff_id) references staff(id) on delete cascade;
`);
    // The chain's tenant guard (20261118110000) and the manager set of day-off (20261224090000).
    await sql(liveFunctionSql('private.tenant_reference_guard()'));
    await sql(liveFunctionSql('private.day_off_manager_ids(uuid)'));
    await sql(await migration('20261225090000_supplies.sql'));
    await sql(await migration('20261225090100_supplies_rpcs.sql'));
    // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
    await applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    // 20261231180000: no reminder is queued while the owner keeps «Закупки» switched off.
    await sql('create table if not exists user_global_roles(user_id uuid, role_id uuid); create table if not exists super_admins_legacy(user_id uuid); alter table roles add column if not exists scope text;');
    await sql(liveFunctionSql('public.finance_is_platform_admin(uuid)'));
    await sql(await migration('20261231180000_business_sections.sql'));
    // 20261231330000: the sections of a member without the retired role manager.
    await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
    // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
    await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
    // 20261231210000 redefined it last (packages and promotions, tested in their own suites).
    await sql(liveFunctionSql('public.set_business_section(uuid,text,boolean,uuid)'));
    await sql(`create table private.test_clock(t timestamptz);
insert into private.test_clock values ('2099-03-10 12:00+06');
create or replace function private.supply_now() returns timestamptz
    language sql stable set search_path = pg_catalog as $$ select coalesce((select t from private.test_clock), now()) $$;`);
    const clock = (local) => sql(`update private.test_clock set t = '${local}+06'`);

    await sql(`
insert into branches(id,biz_id,is_active,name) values ('${B3}','${biz}',false,'Архив');
insert into staff(id,biz_id,branch_id,user_id,is_active,full_name) values
    ('${MA}','${biz}','${B1}','${U.MA}',true,'Айбек'), ('${MB}','${biz}','${B2}','${U.MB}',true,'Бека'),
    ('${MC}','${biz}','${B2}','${U.MC}',true,'Чынара'), ('${MX}','${biz}','${B1}','${U.MX}',false,'Уволен');
insert into staff_branch_assignments(biz_id,staff_id,branch_id,valid_from,valid_to) values
    ('${biz}','${MB}','${B1}','2099-03-01','2099-03-31'), ('${biz}','${MC}','${B1}','2099-02-01','2099-02-28');
insert into roles(key) values ('owner'), ('admin'), ('client'), ('super_admin');
insert into user_roles(user_id,biz_id,role_id) select '${ADMIN}','${biz}',id from roles where key = 'owner'; -- a co-owner: admin is retired (A11)
insert into profiles(id, full_name, phone) values ('${owner}', 'Владелец', '${PHONE}'), ('${ADMIN}', 'Админ', '${PHONE}'),
    ('${U.MA}', 'Айбек П.', '${PHONE}');
insert into auth.users(id, email, phone) values ('${owner}', '${EMAIL}', '${PHONE}');
insert into businesses(id, owner_id, tz) values ('${BIZ2}', '${OWNER2}', 'Asia/Bishkek');
insert into branches(id,biz_id,is_active,name) values ('${B21}','${BIZ2}',true,'Чужой');
insert into staff(id,biz_id,branch_id,user_id,is_active,full_name) values ('${M21}','${BIZ2}','${B21}','${U21}',true,'Чужой мастер');
`);

    const one = async (expression, role = 'service_role') => {
        const out = await sql(`set role ${role}; select (${expression})::text;`);
        return JSON.parse(out.split(/\r?\n/).pop());
    };
    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const raises = (statement, code, message) =>
        assert.rejects(sql(`\\set VERBOSITY verbose\nset role service_role; select (${statement})::text;`), new RegExp(`${code}: ${message}`));
    const q = (text) => (text == null ? 'null' : `'${String(text).replace(/'/g, "''")}'`);
    const staffArg = (staff) => (staff ? `'${staff}'::uuid` : 'null::uuid');
    const board = (actor, branch = null, staff = null, bizId = biz) =>
        one(`supply_board('${actor}','${bizId}',${branch ? `'${branch}'` : 'null'},${staffArg(staff)})`);
    const add = (actor, branch, name, { qty = null, note = null, urgency = null, staff = null } = {}) =>
        one(`supply_add_item('${actor}','${biz}','${branch}',${q(name)},${q(qty)},${q(note)},${q(urgency)},${staffArg(staff)})`);
    const also = (actor, item, urgency = null, staff = null) => one(`supply_also_need('${actor}','${biz}','${item}',${q(urgency)},${staffArg(staff)})`);
    const edit = (actor, item, { name = null, qty, note, urgency = null, staff = null } = {}) =>
        one(`supply_edit_item('${actor}','${biz}','${item}',${q(name)},${q(qty ?? null)},${q(note ?? null)},${q(urgency)},${staffArg(staff)},${qty !== undefined},${note !== undefined})`);
    const mark = (actor, item, status, op, staff = null) =>
        one(`supply_set_status('${actor}','${biz}','${item}',${q(status)},'${op}',${staffArg(staff)})`);
    const round = (actor, branch, date, set = true) => one(`supply_update_round('${actor}','${biz}','${branch}',${date ? `'${date}'` : 'null'},${set},null,false)`);
    const start = (branch, roundId = null) => one(`supply_start('${owner}','${biz}','${branch}',${roundId ? `'${roundId}'` : 'null'})`);
    const stop = (branch, roundId = null) => one(`supply_stop('${owner}','${biz}','${branch}',${roundId ? `'${roundId}'` : 'null'})`);
    const finish = (branch, roundId, amount = null, next = null) =>
        one(`supply_finish('${owner}','${biz}','${branch}','${roundId}',${amount ?? 'null'},${next ? `'${next}'` : 'null'})`);
    const settings = (canAdd = null, out = null, reminders = null) =>
        one(`update_supply_settings('${owner}','${biz}',${canAdd ?? 'null'},${out ?? 'null'},${reminders ?? 'null'})`);
    const count = async (table, where = 'true') => Number(await value(`select count(*) from ${table} where ${where}`));

    // ------------------------------------------------------------ grants
    const tables = ['supply_settings', 'supply_rounds', 'supply_items', 'supply_item_requesters', 'supply_log', 'supply_notification_outbox'];
    assert.equal(await value(`select count(*) from pg_class where relname = any(array['${tables.join("','")}']) and relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = pg_class.oid)`), String(tables.length));
    assert.equal(await value(`select count(*) from unnest(array['${tables.join("','")}']) t cross join unnest(array['anon','authenticated']) r
        where has_table_privilege(r, 'public.' || t, 'select,insert,update,delete,truncate,references,trigger')`), '0');
    assert.equal(await value(`select string_agg(p, ',' order by p) from unnest(array['select','insert','update','delete']) p
        where has_table_privilege('service_role','public.supply_log',p)`), 'insert,select');
    const rpcs = await value(`select string_agg(p.oid::regprocedure::text, ';' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like '%suppl%'`);
    assert.equal(rpcs.split(';').length, 16, rpcs);
    assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like '%suppl%'
          and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
               or not has_function_privilege('service_role', p.oid, 'execute') or not p.prosecdef
               or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
               or not exists (select 1 from unnest(p.proconfig) c where c = 'lock_timeout=5s')
               or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))`), '0');
    assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname like 'supply%'
          and (has_function_privilege('service_role', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')
               or has_function_privilege('authenticated', p.oid, 'execute'))`), '0');
    await assert.rejects(one(`supply_board('${owner}','${biz}',null,null)`, 'authenticated'), /permission denied/);
    // The read-only board and lists are stable; writers volatile (I4).
    assert.equal(await value(`select string_agg(proname || ':' || provolatile::text, ',' order by proname) from pg_proc
        where proname in ('supply_board','supply_history','supply_round_detail','supply_suggest','supply_add_item')`),
        'supply_add_item:v,supply_board:s,supply_history:s,supply_round_detail:s,supply_suggest:s');

    // ------------------------------------------------------------ board, scoping (B1, I3, I4)
    let b = await board(owner);
    assert.equal(b.ok, true);
    assert.deepEqual(b.branches.map((x) => [x.name, x.is_active]), [['Архив', false], ['Восток', true], ['Центр', true]]);
    assert.equal(b.branch_id, B2, 'default: the first active branch by name');
    assert.deepEqual(b.round, { id: null, branch_id: B2, status: 'open', planned_date: null, note: null, started_at: null,
        finished_at: null, total_amount: null, suggested_next_date: null });
    assert.deepEqual(b.items, []);
    assert.deepEqual(b.settings, { staff_can_add: true, notify_out: true, notify_reminders: true });
    assert.equal(b.can_manage, true);
    assert.equal(b.can_add, true);
    assert.equal(b.today, '2099-03-10');
    assert.equal(b.time_zone, 'Asia/Bishkek');
    assert.equal(await count('supply_rounds'), 0, 'the board read wrote nothing');
    assert.equal((await board(ADMIN, B3)).can_manage, false, 'inactive branch: read-only');
    assert.equal((await board(ADMIN, B3)).can_add, false);
    // Masters: home branch and assignments valid today.
    b = await board(U.MA, null, MA);
    assert.deepEqual(b.branches.map((x) => x.id), [B1]);
    assert.equal(b.can_manage, false);
    b = await board(U.MB, null, MB);
    assert.deepEqual(b.branches.map((x) => x.name), ['Восток', 'Центр']);
    assert.equal(b.branch_id, B1, "default: today's assignment");
    assert.equal((await board(U.MC, null, MC)).branch_id, B2, 'an expired assignment does not count');
    await raises(`supply_board('${U.MC}','${biz}','${B1}','${MC}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_board('${U.MA}','${biz}',null,null)`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_board('${U.MX}','${biz}',null,'${MX}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_board('${U.MA}','${biz}',null,'${MB}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_board('${U21}','${biz}',null,'${M21}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_board('${owner}','${biz}','${B21}',null)`, 'P0002', 'SUPPLY_NOT_FOUND');
    await raises(`supply_board(null,'${biz}',null,null)`, '22023', 'SUPPLY_INVALID');
    // Business-local "today": 23:30 on the 31st in Bishkek is still within MB's assignment, 00:30 on 1 April is not.
    await clock('2099-03-31 23:30');
    assert.equal((await board(U.MB, null, MB)).branch_id, B1);
    await clock('2099-04-01 00:30');
    assert.equal((await board(U.MB, null, MB)).branch_id, B2);
    await clock('2099-03-10 12:00');

    // ------------------------------------------------------------ add (B1, B2, I12)
    await raises(`supply_add_item('${owner}','${biz}','${B1}','   ',null,null,null,null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_add_item('${owner}','${biz}','${B1}','${'я'.repeat(81)}',null,null,null,null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_add_item('${owner}','${biz}','${B1}','Мыло','${'1'.repeat(31)}',null,null,null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_add_item('${owner}','${biz}','${B1}','Мыло',null,'${'1'.repeat(201)}',null,null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_add_item('${owner}','${biz}','${B1}','Мыло',null,null,'urgent',null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_add_item('${owner}','${biz}','${B21}','Мыло',null,null,null,null)`, 'P0002', 'SUPPLY_NOT_FOUND');
    await raises(`supply_add_item('${U.MC}','${biz}','${B1}','Мыло',null,null,null,'${MC}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_add_item('${OWNER2}','${biz}','${B1}','Мыло',null,null,null,null)`, '42501', 'SUPPLY_FORBIDDEN');
    assert.deepEqual(await add(owner, B3, 'Мыло'), { ok: false, error: 'SUPPLY_BRANCH_INACTIVE' });
    assert.equal(await count('supply_rounds', `branch_id = '${B3}'`), 0, 'no round on an inactive branch');

    let r = await add(owner, B1, '  Шампунь   для  волос ', { qty: ' 2  бутылки ', note: 'Loreal', urgency: 'out' });
    assert.equal(r.ok, true);
    const shampoo = r.item;
    assert.equal(shampoo.name, 'Шампунь для волос');
    assert.equal(shampoo.qty, '2 бутылки');
    assert.equal(shampoo.urgency, 'out');
    assert.equal(shampoo.status, 'pending');
    assert.equal(shampoo.created_by_kind, 'manager');
    assert.equal(shampoo.created_by_name, 'Владелец');
    assert.equal(shampoo.created_by_former, false);
    assert.equal(shampoo.is_own, true);
    assert.equal(shampoo.requesters_count, 1);
    assert.equal(shampoo.added_while_shopping, false);
    assert.equal(shampoo.carried, false);
    const round1 = shampoo.round_id;
    assert.equal(await count('supply_rounds', `branch_id = '${B1}' and status = 'open'`), 1);
    assert.equal(await count('supply_items', `id = '${shampoo.id}' and biz_id = '${biz}' and branch_id = '${B1}' and name_key = 'шампунь для волос'`), 1);
    // The duplicate key: case, spaces, ё/е.
    r = await add(U.MA, B1, 'ШАМПУНЬ ДЛЯ   волос', { staff: MA });
    assert.equal(r.error, 'SUPPLY_DUPLICATE');
    assert.equal(r.item.id, shampoo.id);
    assert.equal(r.item.is_own, false);
    r = await add(U.MA, B1, 'Ёршик', { staff: MA, urgency: 'low' });
    assert.equal(r.ok, true);
    const brush = r.item;
    assert.equal(brush.created_by_kind, 'staff');
    assert.equal(brush.created_by_name, 'Айбек');
    assert.equal((await add(owner, B1, 'ершик')).error, 'SUPPLY_DUPLICATE');
    assert.equal((await add(owner, B1, 'Ершик  ')).item.id, brush.id);
    // The board: items sorted by urgency, then created_at while open; no phone number or e-mail anywhere.
    b = await board(owner, B1);
    assert.equal(b.round.id, round1);
    assert.deepEqual(b.items.map((x) => x.name), ['Шампунь для волос', 'Ёршик']);
    // Looks for the fixture's phone and e-mail, not a bare '996': the board carries random UUIDs, and a hex
    // UUID contains '996' now and then (a CI run failed on that). '+' and '@' never occur in a UUID.
    const assertNoContacts = (json, label) => {
        for (const leak of [PHONE, '+996', PHONE.slice(4), EMAIL, '@']) assert.ok(!json.includes(leak), `${label}: carries ${leak}`);
    };
    assertNoContacts(JSON.stringify(b), 'manager board');
    assertNoContacts(JSON.stringify(await board(U.MA, null, MA)), 'master board');

    // Limit: 200 pending items per round (rolled back).
    const limit = await value(`begin; set role service_role;
do $$ begin for i in 3..200 loop perform supply_add_item('${owner}','${biz}','${B1}','Пункт ' || i, null, null, null, null); end loop; end $$;
select supply_add_item('${owner}','${biz}','${B1}','Лишний',null,null,null,null)::text; rollback;`);
    assert.deepEqual(JSON.parse(limit), { ok: false, error: 'SUPPLY_LIMIT', limit: 200 });

    // items_out: managers except the actor; the author is the first requester.
    assert.deepEqual(JSON.parse(await value(`select jsonb_build_object('to', recipient_user_ids, 'items', payload -> 'items', 'status', status)::text
        from supply_notification_outbox where event = 'items_out'`)),
        { to: [ADMIN], items: [{ item_id: shampoo.id, actor: owner }], status: 'pending' });
    assert.equal(await value(`select string_agg(user_id::text, ',') from supply_item_requesters where item_id = '${brush.id}'`), U.MA);

    // ------------------------------------------------------------ «Тоже нужно» (I12)
    r = await also(U.MB, shampoo.id, 'low', MB);
    assert.equal(r.item.requesters_count, 2);
    assert.equal(r.item.urgency, 'out', 'urgency never goes down');
    assert.equal((await also(U.MB, shampoo.id, 'none', MB)).item.requesters_count, 2, 'a repeat is a no-op');
    assert.equal((await also(owner, shampoo.id)).item.requesters_count, 2, 'the author is a requester already');
    r = await also(owner, brush.id, 'out');
    assert.equal(r.item.urgency, 'out');
    assert.equal(r.item.requesters_count, 2);
    assert.equal(await count('supply_notification_outbox', `event = 'items_out'`), 1, 'appended to the pending row of the branch');
    assert.deepEqual(JSON.parse(await value(`select (payload -> 'items')::text from supply_notification_outbox where event = 'items_out'`)),
        [{ item_id: shampoo.id, actor: owner }, { item_id: brush.id, actor: owner }]);
    assert.deepEqual(JSON.parse(await value(`select to_jsonb(recipient_user_ids)::text from supply_notification_outbox where event = 'items_out'`)), [ADMIN]);
    await raises(`supply_also_need('${owner}','${biz}','${id(999)}',null,null)`, 'P0002', 'SUPPLY_NOT_FOUND');
    await raises(`supply_also_need('${U.MC}','${biz}','${brush.id}',null,'${MC}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_also_need('${owner}','${biz}','${brush.id}','x',null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_also_need('${OWNER2}','${BIZ2}','${brush.id}',null,null)`, 'P0002', 'SUPPLY_NOT_FOUND');

    // ------------------------------------------------------------ edit (last write wins)
    r = await edit(U.MA, brush.id, { name: 'Ершик для раковины', qty: '3 шт', staff: MA });
    assert.equal(r.item.name, 'Ершик для раковины');
    assert.equal(r.item.qty, '3 шт');
    assert.equal((await edit(U.MA, brush.id, { qty: null, staff: MA })).item.qty, null, 'null clears when sent');
    assert.equal((await edit(U.MA, brush.id, { note: 'синий', staff: MA })).item.qty, null, 'a missing key keeps');
    await raises(`supply_edit_item('${U.MA}','${biz}','${shampoo.id}','Другое',null,null,null,'${MA}',false,false)`, '42501', 'SUPPLY_FORBIDDEN');
    r = await add(owner, B1, 'Перчатки');
    const gloves = r.item;
    r = await edit(owner, gloves.id, { name: 'шампунь для волос' });
    assert.equal(r.error, 'SUPPLY_DUPLICATE');
    assert.equal(r.item.id, shampoo.id);
    assert.equal((await edit(owner, gloves.id, { name: 'ПЕРЧАТКИ' })).item.name, 'ПЕРЧАТКИ', 'the same key, a new spelling');
    await raises(`supply_edit_item('${owner}','${biz}','${gloves.id}','',null,null,null,null,false,false)`, '22023', 'SUPPLY_INVALID');

    // ------------------------------------------------------------ status marks and op ids (B4, I10)
    await raises(`supply_set_status('${owner}','${biz}','${shampoo.id}','bought',null,null)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_set_status('${owner}','${biz}','${shampoo.id}','carried','${OP(99)}',null)`, '22023', 'SUPPLY_INVALID');
    r = await mark(owner, shampoo.id, 'bought', OP(1));
    assert.equal(r.replayed, false);
    assert.equal(r.item.status, 'bought');
    assert.equal(r.item.marked_by_name, 'Владелец');
    const logs = await count('supply_log');
    r = await mark(owner, shampoo.id, 'bought', OP(1));
    assert.equal(r.replayed, true);
    assert.equal(await count('supply_log'), logs, 'a replay writes nothing');
    assert.equal((await mark(owner, shampoo.id, 'pending', OP(1))).item.status, 'bought', 'a replay never applies a different status');
    await raises(`supply_set_status('${owner}','${biz}','${gloves.id}','bought','${OP(1)}',null)`, '22023', 'SUPPLY_INVALID');
    assert.equal((await mark(owner, shampoo.id, 'pending', OP(2))).item.marked_at, null, 'un-mark');
    assert.equal((await mark(owner, shampoo.id, 'bought', OP(3))).item.status, 'bought');
    assert.equal((await also(U.MB, shampoo.id, null, MB)).error, 'SUPPLY_NOT_PENDING');
    assert.equal((await edit(owner, shampoo.id, { qty: '1' })).error, 'SUPPLY_NOT_PENDING');
    // Masters: own item, pending <-> removed only.
    await raises(`supply_set_status('${U.MA}','${biz}','${brush.id}','bought','${OP(4)}','${MA}')`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_set_status('${U.MA}','${biz}','${gloves.id}','removed','${OP(5)}','${MA}')`, '42501', 'SUPPLY_FORBIDDEN');
    assert.equal((await mark(U.MA, brush.id, 'removed', OP(6), MA)).item.status, 'removed');
    assert.equal((await mark(U.MA, brush.id, 'pending', OP(7), MA)).item.status, 'pending', 'restore');
    assert.equal((await mark(owner, brush.id, 'not_found', OP(8))).item.status, 'not_found');
    assert.equal((await mark(U.MA, brush.id, 'removed', OP(9), MA)).error, 'SUPPLY_NOT_PENDING', 'a manager marked it meanwhile');
    // A restore meets a pending item of the same name (B3).
    r = await add(owner, B1, 'Мыло');
    const soap = r.item;
    await mark(owner, soap.id, 'removed', OP(10));
    const soap2 = (await add(U.MA, B1, 'мыло', { staff: MA })).item;
    r = await mark(owner, soap.id, 'pending', OP(11));
    assert.equal(r.error, 'SUPPLY_DUPLICATE');
    assert.equal(r.item.id, soap2.id);
    assert.equal(await count('supply_log', `client_op_id = '${OP(11)}'`), 0, 'a refusal records no op');

    // ------------------------------------------------------------ settings: staff_can_add off freezes every master write (I2)
    assert.deepEqual((await settings(false)).settings, { staff_can_add: false, notify_out: true, notify_reminders: true });
    assert.deepEqual(await add(U.MA, B1, 'Новое', { staff: MA }), { ok: false, error: 'SUPPLY_ADD_DISABLED' });
    assert.deepEqual(await also(U.MA, gloves.id, null, MA), { ok: false, error: 'SUPPLY_ADD_DISABLED' });
    assert.deepEqual(await edit(U.MA, soap2.id, { qty: '1', staff: MA }), { ok: false, error: 'SUPPLY_ADD_DISABLED' });
    assert.deepEqual(await mark(U.MA, soap2.id, 'removed', OP(12), MA), { ok: false, error: 'SUPPLY_ADD_DISABLED' });
    assert.equal((await board(U.MA, null, MA)).can_add, false);
    assert.equal((await add(ADMIN, B1, 'Ватные диски')).ok, true, 'managers still add');
    await settings(true);
    await raises(`update_supply_settings('${U.MA}','${biz}',true,null,null)`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`update_supply_settings('${owner}','${id(998)}',true,null,null)`, 'P0002', 'SUPPLY_NOT_FOUND');

    // ------------------------------------------------------------ round: date, start, stop
    assert.deepEqual(await round(owner, B1, '2099-03-09'), { ok: false, error: 'SUPPLY_DATE_PAST' });
    await raises(`supply_update_round('${owner}','${biz}','${B1}','2100-06-01',true,null,false)`, '22023', 'SUPPLY_INVALID');
    await raises(`supply_update_round('${U.MA}','${biz}','${B1}','2099-03-12',true,null,false)`, '42501', 'SUPPLY_FORBIDDEN');
    r = await round(owner, B1, '2099-03-12');
    assert.equal(r.round.planned_date, '2099-03-12');
    assert.equal(r.round.suggested_next_date, '2099-03-17', 'no previous round: today + 7');
    r = await one(`supply_update_round('${owner}','${biz}','${B1}',null,false,'  Купить в «Глобусе» ',true)`);
    assert.equal(r.round.note, 'Купить в «Глобусе»');
    assert.equal(r.round.planned_date, '2099-03-12', 'the date is kept when not sent');
    assert.deepEqual(await one(`supply_update_round('${owner}','${biz}','${B3}','2099-03-12',true,null,false)`), { ok: false, error: 'SUPPLY_BRANCH_INACTIVE' });
    assert.deepEqual(await start(B2), { ok: false, error: 'SUPPLY_EMPTY' }, 'no round yet');
    await round(owner, B2, null);
    assert.deepEqual(await start(B2), { ok: false, error: 'SUPPLY_EMPTY' }, 'a round with nothing pending');
    assert.deepEqual(await one(`supply_finish('${owner}','${biz}','${B1}','${round1}',null,null)`), { ok: false, error: 'SUPPLY_NOT_SHOPPING' });
    await raises(`supply_start('${owner}','${biz}','${B1}','${id(997)}')`, 'P0002', 'SUPPLY_NOT_FOUND');
    r = await start(B1, round1);
    assert.equal(r.round.status, 'shopping');
    assert.ok(r.round.started_at);
    assert.equal((await start(B1, round1)).round.status, 'shopping', 'a repeated start is a no-op');
    r = await add(U.MA, B1, 'Салфетки', { staff: MA });
    assert.equal(r.item.added_while_shopping, true);
    const napkins = r.item;
    b = await board(owner, B1);
    assert.deepEqual(b.items.filter((x) => x.urgency === 'none').map((x) => x.name), [...b.items.filter((x) => x.urgency === 'none').map((x) => x.name)]
        .sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase(), 'ru')), 'shopping: by name within an urgency');
    assert.equal((await stop(B1, round1)).round.status, 'open');
    assert.equal((await stop(B1, round1)).round.started_at, null, 'a repeated stop is a no-op');
    assert.equal(await count('supply_items', `id = '${shampoo.id}' and status = 'bought'`), 1, 'stop keeps the marks');
    await start(B1, round1);

    // ------------------------------------------------------------ finish and carry-over (B3, I8)
    // «Лак»: a not_found row and a later pending row of the same name; only the pending one is carried.
    const lac1 = (await add(owner, B1, 'Лак', { urgency: 'out', qty: '2' })).item;
    await mark(owner, lac1.id, 'not_found', OP(20));
    const lac2 = (await add(U.MB, B1, 'лак', { staff: MB, urgency: 'low' })).item;
    await also(U.MA, lac2.id, null, MA);
    // «Пенка»: two not_found rows of one name cannot exist (pending is unique); the oldest not_found alone.
    const foam = (await add(owner, B1, 'Пенка')).item;
    await mark(owner, foam.id, 'not_found', OP(21));
    await mark(owner, gloves.id, 'removed', OP(22));
    await raises(`supply_finish('${owner}','${biz}','${B1}','${round1}',-1,null)`, '22023', 'SUPPLY_INVALID');
    assert.deepEqual(await finish(B1, round1, null, '2099-03-01'), { ok: false, error: 'SUPPLY_DATE_PAST' });
    const before = JSON.parse(await value(`select jsonb_object_agg(status, n)::text from (select status, count(*) n from supply_items
        where round_id = '${round1}' group by status) x`));
    r = await finish(B1, round1, 1520.5, '2099-03-19');
    assert.equal(r.ok, true);
    assert.equal(r.repeat, false);
    const expectedCarry = ['ватные диски', 'ершик для раковины', 'лак', 'мыло', 'пенка', 'салфетки'];
    assert.equal(r.carried, expectedCarry.length, JSON.stringify(before));
    assert.equal(r.finished_round.status, 'done');
    assert.equal(r.finished_round.total_amount, 1520.5);
    assert.equal(r.finished_round.finished_by_name, 'Владелец');
    assert.equal(r.finished_round.bought_count, 1);
    assert.equal(r.finished_round.removed_count, 2);
    assert.equal(r.finished_round.carried_count, before.pending + before.not_found);
    assert.equal(r.finished_round.suggested_next_date, null);
    const round2 = r.round.id;
    assert.equal(r.round.status, 'open');
    assert.equal(r.round.planned_date, '2099-03-19');
    assert.equal(r.round.suggested_next_date, '2099-03-17', 'today + 7 = the interval 12 -> 19 March');
    assert.equal(await value(`select string_agg(name_key, ',' order by name_key) from supply_items where round_id = '${round2}'`), expectedCarry.join(','));
    const lac = JSON.parse(await value(`select row_to_json(i)::text from supply_items i where round_id = '${round2}' and name_key = 'лак'`));
    assert.equal(lac.carried_from, lac2.id, 'the pending row is kept');
    assert.equal(lac.urgency, 'out', 'urgency max of the merged rows');
    assert.equal(lac.name, 'лак');
    assert.equal(lac.created_by_kind, 'staff');
    assert.equal(lac.created_at, lac2.created_at, 'created_at kept');
    assert.equal(await value(`select string_agg(user_id::text, ',' order by user_id) from supply_item_requesters where item_id = '${lac.id}'`),
        [owner, U.MA, U.MB].sort().join(','), 'requesters merged');
    assert.equal(JSON.parse(await value(`select row_to_json(i)::text from supply_items i where round_id = '${round2}' and name_key = 'пенка'`)).carried_from, foam.id);
    assert.equal(await count('supply_items', `round_id = '${round1}' and status in ('pending','not_found')`), 0, 'every source row is carried');
    assert.equal(await count('supply_rounds', `branch_id = '${B1}' and status <> 'done'`), 1);
    b = await board(owner, B1);
    assert.equal(b.round.id, round2);
    assert.ok(b.items.every((x) => x.carried && !x.added_while_shopping));
    // A retried finish, a start/stop of the done round, marks on its items.
    r = await finish(B1, round1, 1520.5, '2099-03-19');
    assert.equal(r.repeat, true);
    assert.equal(r.round.id, round2);
    assert.equal(r.carried, before.pending + before.not_found);
    assert.deepEqual(await start(B1, round1), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    assert.deepEqual(await stop(B1, round1), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    // The date and note of the round the user saw: a finished one is refused, the current one is accepted.
    assert.deepEqual(await one(`supply_update_round('${owner}','${biz}','${B1}','2099-04-01',true,null,false,'${round1}')`), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    await raises(`supply_update_round('${owner}','${biz}','${B1}','2099-04-01',true,null,false,'${id(556)}')`, 'P0002', 'SUPPLY_NOT_FOUND');
    {
        const current = (await board(owner, B1)).round;
        const kept = await one(`supply_update_round('${owner}','${biz}','${B1}',null,false,null,false,'${current.id}')`);
        assert.equal(kept.round.planned_date, current.planned_date, 'the current round id passes the guard');
    }
    assert.deepEqual(await mark(owner, gloves.id, 'pending', OP(23)), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    assert.deepEqual(await mark(owner, napkins.id, 'bought', OP(24)), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    assert.deepEqual(await also(owner, napkins.id), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    assert.deepEqual(await edit(owner, napkins.id, { qty: '1' }), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    r = await mark(owner, shampoo.id, 'bought', OP(1));
    assert.equal(r.replayed, true, 'a replay after the finish is still a replay');
    // History and detail (managers only).
    r = await one(`supply_history('${owner}','${biz}','${B1}',null,20)`);
    assert.equal(r.rounds.length, 1);
    assert.equal(r.has_more, false);
    assert.equal(r.rounds[0].id, round1);
    assert.equal((await one(`supply_history('${owner}','${biz}','${B1}','${r.rounds[0].finished_at}',20)`)).rounds.length, 0);
    await raises(`supply_history('${U.MA}','${biz}','${B1}',null,20)`, '42501', 'SUPPLY_FORBIDDEN');
    await raises(`supply_history('${owner}','${biz}','${B1}',null,0)`, '22023', 'SUPPLY_INVALID');
    r = await one(`supply_round_detail('${owner}','${biz}','${round1}')`);
    assert.equal(r.round.id, round1);
    assert.equal(r.items.length, Object.values(before).reduce((x, y) => x + y, 0));
    await raises(`supply_round_detail('${OWNER2}','${BIZ2}','${round1}')`, 'P0002', 'SUPPLY_NOT_FOUND');
    // Suggestions: past names of the business, never one pending now (rows are dated on the real clock).
    await sql(`update private.test_clock set t = null`);
    r = await one(`supply_suggest('${owner}','${biz}','${B1}','ш',null)`);
    assert.deepEqual(r.names, ['Шампунь для волос'], 'bought last round, not pending now');
    assert.deepEqual((await one(`supply_suggest('${owner}','${biz}','${B1}','ДЛЯ',null)`)).names, ['Шампунь для волос'], 'a word of the name');
    assert.deepEqual((await one(`supply_suggest('${owner}','${biz}','${B1}','лак',null)`)).names, [], 'pending now');
    assert.deepEqual((await one(`supply_suggest('${owner}','${biz}','${B1}','%',null)`)).names, [], 'like wildcards are escaped');
    assert.deepEqual((await one(`supply_suggest('${U.MB}','${biz}','${B2}','пер','${MB}')`)).names, ['ПЕРЧАТКИ'], 'other branches of the business too');
    await clock('2099-03-10 12:00');
    await raises(`supply_suggest('${U.MC}','${biz}','${B1}','ш','${MC}')`, '42501', 'SUPPLY_FORBIDDEN');

    // ------------------------------------------------------------ concurrency
    // One current round under concurrent first writes (B2 has a round from the date update: use a new branch).
    const B4 = id(8);
    await sql(`insert into branches(id,biz_id,is_active,name) values ('${B4}','${biz}',true,'Юг')`);
    let results = await Promise.all(Array.from({ length: 6 }, (_, i) => add(owner, B4, `Товар ${i}`)));
    assert.ok(results.every((x) => x.ok), JSON.stringify(results));
    assert.equal(await count('supply_rounds', `branch_id = '${B4}'`), 1);
    assert.equal(new Set(results.map((x) => x.item.round_id)).size, 1);
    results = await Promise.all(Array.from({ length: 4 }, () => add(U.MB, B1, 'Одно и то же', { staff: MB })));
    assert.equal(results.filter((x) => x.ok).length, 1, 'concurrent duplicates: exactly one is added');
    assert.ok(results.filter((x) => !x.ok).every((x) => x.error === 'SUPPLY_DUPLICATE'));
    // The same op id twice at once: one applies, one is a replay.
    const towel = (await add(owner, B1, 'Полотенца')).item;
    results = await Promise.all([mark(owner, towel.id, 'bought', OP(30)), mark(owner, towel.id, 'bought', OP(30))]);
    assert.deepEqual(results.map((x) => x.replayed).sort(), [false, true]);
    assert.equal(await count('supply_log', `client_op_id = '${OP(30)}'`), 1);
    // Two finishers: one finishes and carries, the other answers repeat; the carry happens once.
    await start(B4);
    const round4 = (await board(owner, B4)).round.id;
    results = await Promise.all([finish(B4, round4), finish(B4, round4)]);
    assert.deepEqual(results.map((x) => x.repeat).sort(), [false, true], JSON.stringify(results));
    assert.ok(results.every((x) => x.ok && x.carried === 6));
    assert.equal(await count('supply_rounds', `branch_id = '${B4}'`), 2);
    assert.equal(await count('supply_items', `branch_id = '${B4}' and status = 'pending'`), 6);

    let racer = 0;
    // Runs `first` in a transaction that stays open until `second` is blocked on a lock or has finished
    // (at most `timeout` s), then commits (as the day-off suite): the database decides, not process timings.
    async function race(first, second, timeout = 15) {
        racer += 1;
        const name = `first_${racer}_${Date.now()}`;
        const a = sql(`set application_name='${name}'; set role service_role; begin; ${first}; reset role;
do $w$ declare seen boolean := false; begin
    for i in 1..${timeout * 40} loop
        perform pg_stat_clear_snapshot();
        exit when exists (select 1 from pg_stat_activity where application_name = '${name}_b' and wait_event_type = 'Lock');
        seen := seen or exists (select 1 from pg_stat_activity where application_name = '${name}_b');
        exit when seen and not exists (select 1 from pg_stat_activity where application_name = '${name}_b');
        perform pg_sleep(0.025);
    end loop;
end $w$;
select 'BLOCKED=' || exists (select 1 from pg_stat_activity where application_name = '${name}_b' and wait_event_type = 'Lock');
commit;`);
        a.catch(() => {});
        let ready = false;
        for (let i = 0; i < 300 && !ready; i += 1) {
            ready = await value(`select count(*) from pg_stat_activity where application_name = '${name}' and wait_event = 'PgSleep'`) === '1';
            if (!ready) await delay(20);
        }
        assert.ok(ready, `the first session did not reach its wait: ${first}`);
        const bSession = sql(`set application_name='${name}_b'; set role service_role; ${second}; select pg_sleep(0.1);`);
        bSession.catch(() => {});
        const settled = await Promise.allSettled([a, bSession]);
        for (const x of settled) assert.ok(!(x.status === 'rejected' && /deadlock detected/.test(String(x.reason?.message))), 'deadlock (40P01)');
        assert.equal(settled[0].status, 'fulfilled', String(settled[0].reason?.message));
        const blocked = String(settled[0].value).split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('BLOCKED='));
        return { a: settled[0], b: settled[1], waited: blocked === 'BLOCKED=true' };
    }
    const lastJson = (settled) => JSON.parse(String(settled.value).split(/\r?\n/).filter((l) => l.startsWith('{')).pop());

    // An add during a finish waits for the round lock and lands in the new round: never pending in a done round.
    await start(B4);
    const round4b = (await board(owner, B4)).round.id;
    let x = await race(`select supply_finish('${owner}','${biz}','${B4}','${round4b}',null,null)::text`,
        `select supply_add_item('${ADMIN}','${biz}','${B4}','Добавлено во время завершения',null,null,null,null)::text`);
    assert.ok(x.waited, 'the add waited for the finisher');
    const added = lastJson(x.b);
    assert.equal(added.ok, true);
    assert.equal(added.item.round_id, (await board(owner, B4)).round.id, 'the add went into the new current round');
    assert.equal(await count('supply_items i join supply_rounds r on r.id = i.round_id', `r.status = 'done' and i.status = 'pending'`), 0,
        'no pending item is left in a done round');
    // A mark during a finish waits too and then meets the done round (no lost write, no 40P01).
    await start(B4);
    const round4c = (await board(owner, B4)).round.id;
    const item4 = JSON.parse(await value(`select row_to_json(i)::text from supply_items i where round_id = '${round4c}' and status = 'pending' order by id limit 1`));
    x = await race(`select supply_finish('${owner}','${biz}','${B4}','${round4c}',null,null)::text`,
        `select supply_set_status('${owner}','${biz}','${item4.id}','bought','${OP(40)}',null)::text`);
    assert.ok(x.waited);
    assert.deepEqual(lastJson(x.b), { ok: false, error: 'SUPPLY_ROUND_DONE' });
    // A first write racing another first write on a branch without a round: one round, both items.
    const B5 = id(9);
    await sql(`insert into branches(id,biz_id,is_active,name) values ('${B5}','${biz}',true,'Запад')`);
    x = await race(`select supply_add_item('${owner}','${biz}','${B5}','Первый',null,null,null,null)::text`,
        `select supply_update_round('${ADMIN}','${biz}','${B5}','2099-03-20',true,null,false)::text`);
    assert.ok(x.waited, 'the second first write waited on the unique current-round index');
    assert.equal(await count('supply_rounds', `branch_id = '${B5}'`), 1);
    assert.equal(lastJson(x.b).round.planned_date, '2099-03-20');
    assert.equal(await count('supply_items i join supply_rounds r on r.id = i.round_id', `r.branch_id = '${B5}' and r.planned_date = '2099-03-20'`), 1);

    // ------------------------------------------------------------ items_out batching and the outbox worker (B6)
    await sql(`delete from supply_notification_outbox`);
    await clock('2099-03-10 12:00');
    const B5round = (await board(owner, B5)).round.id;
    await add(U.MA, B1, 'Краска', { urgency: 'out', staff: MA });
    assert.deepEqual(JSON.parse(await value(`select to_jsonb(recipient_user_ids)::text from supply_notification_outbox where event = 'items_out'`)),
        [owner, ADMIN].sort(), 'a master marks: every manager');
    await add(owner, B1, 'Фольга', { urgency: 'out' });
    assert.equal(await count('supply_notification_outbox', `event = 'items_out' and branch_id = '${B1}'`), 1);
    assert.equal(await value(`select jsonb_array_length(payload -> 'items') from supply_notification_outbox where event = 'items_out'`), '2');
    await add(owner, B5, 'Скотч', { urgency: 'out' });
    assert.equal(await count('supply_notification_outbox', `event = 'items_out'`), 2, 'one row per branch');
    // Sent: the next one waits an hour after it.
    await sql(`update supply_notification_outbox set status = 'sent', sent_at = now() - interval '20 minutes' where branch_id = '${B1}'`);
    await add(owner, B1, 'Ацетон', { urgency: 'out' });
    assert.equal(await value(`select round(extract(epoch from (next_attempt_at - (now() - interval '20 minutes'))) / 60)::int
        from supply_notification_outbox where branch_id = '${B1}' and status = 'pending'`), '60');
    await assert.rejects(sql(`set role service_role; select private.supply_out_of_quiet('${biz}', now());`), /permission denied/,
        'private helpers are not callable by the service role');
    // Out of the quiet hours (business-local): a row due at 22:30 waits until 09:00, one due at 08:59 a minute.
    const dueIn = async () => Number(await value(`select round(extract(epoch from (max(next_attempt_at) - now())) / 60)::int
        from supply_notification_outbox where branch_id = '${B5}' and status = 'pending'`));
    await sql(`delete from supply_notification_outbox where branch_id = '${B5}'`);
    await clock('2099-03-10 22:30');
    await add(owner, B5, 'Ночное', { urgency: 'out' });
    assert.equal(await dueIn(), 630);
    await sql(`delete from supply_notification_outbox where branch_id = '${B5}'`);
    await clock('2099-03-11 08:59');
    await add(owner, B5, 'Утреннее', { urgency: 'out' });
    assert.equal(await dueIn(), 1);
    await sql(`delete from supply_notification_outbox where branch_id = '${B5}'`);
    await clock('2099-03-11 21:59');
    await add(owner, B5, 'Вечернее', { urgency: 'out' });
    assert.equal(await dueIn(), 0);
    await clock('2099-03-10 12:00');
    // notify_out off: nothing queued; a raise to out by «Тоже нужно» / edit queues once on.
    await sql(`delete from supply_notification_outbox`);
    await settings(null, false);
    await add(owner, B1, 'Бумага', { urgency: 'out' });
    assert.equal(await count('supply_notification_outbox'), 0);
    await settings(null, true);
    const paper2 = (await add(owner, B1, 'Бумага 2')).item;
    await edit(owner, paper2.id, { urgency: 'out' });
    await edit(owner, paper2.id, { urgency: 'out' });
    assert.equal(await value(`select jsonb_array_length(payload -> 'items') from supply_notification_outbox`), '1', 'raising to out once');
    await edit(owner, paper2.id, { urgency: 'low' });
    await edit(owner, paper2.id, { urgency: 'out' });
    assert.equal(await value(`select jsonb_array_length(payload -> 'items') from supply_notification_outbox`), '1', 'a raised item is listed once');
    // Worker protocol: claim (service role only), finish with the lease, lost lease.
    await assert.rejects(sql(`set role authenticated; select * from claim_supply_notifications(5, 60, null);`), /permission denied/);
    await sql(`update supply_notification_outbox set next_attempt_at = now() - interval '1 minute'`);
    const claimed = JSON.parse(await value(`set role service_role; select coalesce(jsonb_agg(to_jsonb(c)), '[]')::text from claim_supply_notifications(5, 60, null) c`));
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].status, 'processing');
    await add(owner, B1, 'Бумага 3', { urgency: 'out' });
    assert.equal(await count('supply_notification_outbox', `status = 'pending'`), 1, 'a row being sent is not appended to');
    assert.ok(Number(await value(`select extract(epoch from next_attempt_at - now()) from supply_notification_outbox where status = 'pending'`)) > 3500,
        'the next one waits an hour after the one being sent');
    await assert.rejects(sql(`\\set VERBOSITY verbose\nset role service_role; select finish_supply_notification('${claimed[0].id}','${id(555)}','sent',null,'{}');`), /PT409: OUTBOX_LEASE_LOST/);
    assert.equal(await value(`set role service_role; select finish_supply_notification('${claimed[0].id}','${claimed[0].lease_token}','retry','x','{}')`), 'pending');
    assert.equal(await count('supply_notification_outbox', `status = 'pending'`), 2, 'a retried row and a new one may both wait');
    // A row that reached some recipients and waits for a retry is never appended to: those recipients would
    // never hear of the new item (P1 review F1).
    await sql(`delete from supply_notification_outbox`);
    assert.equal((await add(U.MA, B1, 'Клей для ресниц', { urgency: 'out', staff: MA })).ok, true);
    await sql(`update supply_notification_outbox set next_attempt_at = now() - interval '1 minute'`);
    const tried = JSON.parse(await value(`set role service_role; select coalesce(jsonb_agg(to_jsonb(c)), '[]')::text from claim_supply_notifications(5, 60, null) c`));
    assert.equal(tried.length, 1);
    assert.equal(await value(`set role service_role; select finish_supply_notification('${tried[0].id}','${tried[0].lease_token}','retry','x','{${owner}}')`), 'pending');
    assert.equal((await add(U.MA, B1, 'Лак для волос', { urgency: 'out', staff: MA })).ok, true);
    assert.equal(await count('supply_notification_outbox', `status = 'pending' and event = 'items_out'`), 2, 'a new row, not an append to the retried one');
    assert.equal(await value(`select jsonb_array_length(payload -> 'items') from supply_notification_outbox where id = '${tried[0].id}'`), '1');

    // ------------------------------------------------------------ reminders (I5)
    await sql(`delete from supply_notification_outbox`);
    await round(owner, B1, '2099-03-11');
    await round(owner, B4, '2099-03-11');
    await sql(`update branches set is_active = false where id = '${B4}'`);
    const remind = () => one(`enqueue_supply_reminders(500)`);
    await clock('2099-03-10 17:59');
    assert.equal(await remind(), 0);
    await clock('2099-03-10 18:00');
    assert.equal(await remind(), 2, 'managers and masters of B1; the inactive branch is skipped');
    const rows = JSON.parse(await value(`select jsonb_object_agg(event, jsonb_build_object('to', recipient_user_ids, 'key', dedupe_key,
        'payload', payload, 'due', next_attempt_at <= now() + interval '1 second'))::text from supply_notification_outbox`));
    const r1 = (await board(owner, B1)).round.id;
    assert.deepEqual(rows.reminder_managers, { to: [owner, ADMIN].sort(), key: `rm:${r1}:2099-03-11`, payload: { planned_date: '2099-03-11' }, due: true });
    assert.deepEqual(rows.reminder_staff.to, [other, U.MA, U.MB].sort(), 'home masters and today\'s assignment; managers and inactive cards excluded');
    assert.equal(await remind(), 0, 'once per round and date');
    // A branch without masters: the managers' reminder, a skipped masters' row, and the round is not picked again.
    await round(owner, B5, '2099-03-11');
    assert.equal(await remind(), 1, 'B5: managers only, it has no masters');
    assert.equal(await count('supply_notification_outbox', `status = 'skipped' and dedupe_key like 'rs:%' and branch_id = '${B5}'`), 1);
    assert.equal(await remind(), 0, 'a round with nobody to tell is not picked again');
    await round(owner, B5, null);
    await clock('2099-03-10 22:30');
    await sql(`delete from supply_notification_outbox`);
    await settings(false);
    assert.equal(await remind(), 1, 'staff_can_add off: managers only');
    assert.equal(await value(`select round(extract(epoch from (next_attempt_at - now())) / 60)::int from supply_notification_outbox`), '630', 'quiet hours: 09:00 local');
    await settings(true);
    await clock('2099-03-11 12:00');
    assert.equal(await remind(), 0, 'the day itself: nothing new');
    await clock('2099-03-12 09:59');
    assert.equal(await remind(), 0);
    await clock('2099-03-12 10:00');
    assert.equal(await remind(), 1, 'overdue');
    assert.equal(await value(`select event || ':' || dedupe_key from supply_notification_outbox where event = 'overdue'`), `overdue:od:${r1}:2099-03-11`);
    await clock('2099-03-14 11:00');
    assert.equal(await remind(), 0, 'once per planned date');
    await sql(`delete from supply_notification_outbox`);
    await settings(null, null, false);
    assert.equal(await remind(), 0, 'notify_reminders off');
    await settings(null, null, true);
    // «Разделы»: «Закупки» switched off by the owner queues nothing; switched on again, the overdue round is reported.
    await sql(`insert into business_sections(biz_id, section, is_on) values ('${biz}', 'supplies', false)`);
    assert.equal(await remind(), 0, 'the section is off');
    await sql(`update business_sections set is_on = true where biz_id = '${biz}'`);
    assert.equal(await remind(), 1, 'the section is on again: overdue');
    await sql(`delete from supply_notification_outbox`);
    await raises(`enqueue_supply_reminders(0)`, '22023', 'SUPPLY_INVALID');
    await clock('2099-03-10 12:00');

    // ------------------------------------------------------------ tenant guards, cascades
    await assert.rejects(sql(`insert into supply_items(round_id,biz_id,branch_id,name,name_key,created_by,created_by_kind)
        values ('${r1}','${biz}','${B21}','x','x','${owner}','manager')`), /TENANT_REFERENCE_MISMATCH/);
    await assert.rejects(sql(`insert into supply_rounds(biz_id,branch_id) values ('${biz}','${B21}')`), /TENANT_REFERENCE_MISMATCH/);
    await assert.rejects(sql(`insert into supply_items(round_id,biz_id,branch_id,name,name_key,created_by,created_by_kind,created_by_staff)
        values ('${r1}','${biz}','${B1}','x','x','${owner}','staff','${M21}')`), /TENANT_REFERENCE_MISMATCH/);
    // A master leaves: their items stay, «бывший сотрудник».
    await sql(`update staff set is_active = false where id = '${MB}'`);
    let item = (await board(owner, B1)).items.find((i) => i.name === 'лак');
    assert.equal(item.created_by_former, true);
    assert.equal(item.created_by_name, 'Бека');
    await sql(`delete from staff_branch_assignments where staff_id = '${MB}'; delete from staff where id = '${MB}'`);
    item = (await board(owner, B1)).items.find((i) => i.name === 'лак');
    assert.equal(item.created_by_former, true);
    assert.equal(item.created_by_name, null);
    assert.equal(item.created_by_kind, 'staff');
    // Branch delete: rounds, items, requesters, log and outbox of the branch go with it.
    await add(owner, B5, 'Ещё', { urgency: 'out' });
    await sql(`delete from branches where id = '${B5}'`);
    assert.equal(await value(`select (select count(*) from supply_rounds where branch_id = '${B5}') + (select count(*) from supply_items where branch_id = '${B5}')
        + (select count(*) from supply_log where branch_id = '${B5}') + (select count(*) from supply_notification_outbox where branch_id = '${B5}')
        + (select count(*) from supply_rounds where id = '${B5round}')`), '0');
    // Business delete: everything of the business.
    await sql(`delete from businesses where id = '${biz}'`);
    assert.equal(await value(`select (select count(*) from supply_rounds) + (select count(*) from supply_items) + (select count(*) from supply_item_requesters)
        + (select count(*) from supply_log) + (select count(*) from supply_notification_outbox) + (select count(*) from supply_settings)`), '0');

    await sql(`drop table private.test_clock cascade;
create or replace function private.supply_now() returns timestamptz language sql stable set search_path = pg_catalog as $$ select now() $$;
revoke all on function private.supply_now() from public, anon, authenticated, service_role;`);
    await assertLiveFunctions(sql, { suite: 'test-supplies-db.mjs' });
});
console.log('PASS: supplies: grants, scoping, board without writes or contacts, refusals, «Тоже нужно», op ids, finish carry-over, concurrency without lost items or 40P01, items_out batching, reminders, outbox, guards, cascades');
