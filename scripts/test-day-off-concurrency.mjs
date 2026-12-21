// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-day-off-concurrency.mjs
//
// 20261224090000_staff_day_off + 20261224090100_staff_day_off_rpcs + 20261224100000_day_off_perf (day-off contract §3, ARCH_REVIEW §10) on
// the explicit-schedule fixture, with the foreign keys production has between businesses, branches, staff,
// time off and bookings. private.day_off_now() reads a test clock (stubbed below) so the suite can walk the
// window in Asia/Bishkek: W = 2099-01-05..11 (Mon..Sun), W+1 = 2099-01-12..18.
//   - grants: tables and RPCs service role only, nothing for PUBLIC/anon/authenticated, RLS on, log append-only;
//   - feature off: claims refused, create_staff_absence is the plain insert;
//   - window and freeze: Mon 09:59 / 10:00, a day of W, a past day, W+2, Sun 23:59 / Mon 00:00 for cancel;
//   - groups: the owner's example (master 1 in branches 1+2, master 2 only in 2: Tue taken for master 1 and
//     every master of branch 1), an independent branch, a transitive chain A-B-C;
//   - first come first served: parallel claims in two branches of one group, exactly one wins; the place
//     index refuses a second place even past the RPC;
//   - lock order: claim vs a booking insert (both orders, the master's row), vs create_staff_absence (both
//     orders), vs deactivation of the same master, vs a booking in another branch of the group: no 40P01;
//     DAY_OFF_STALE when the group grows while the claim waits for the master's row;
//   - quota, DAY_OFF_HAS_BOOKINGS (never forced), fixed vs pick, regular days off occupy (D1 too) except on
//     a closed home branch or without a schedule;
//   - manager force / keep / release with log and outbox rows, frozen-week changes, conflicts after a merge;
//   - R4 sync trigger, deactivation, FK cascades on branch, staff and business delete;
//   - boards never carry an absence reason; every refusal code is reachable; outbox worker, quiet hours and
//     the weekly summary;
//   - set-based planned days (20261224100000): private.schedule_planned_days equals schedule_planned_day over
//     these fixtures (claims and absences present), the claim's narrowed recompute gives the same group, and a
//     legacy-rule master on an absence day still links his branches (CONTRACT §11 #28);
//   - timing of the claim checks on a 30-master group (printed).
import assert from 'node:assert/strict';
import { applyMigrationFunctionsWhereExist, assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { closeDayCommand, setupScheduleFixture, migration, id, biz, branch as B1, branch2 as B2, staff as M0, owner, other } from './lib/explicit-schedule-fixture.mjs';

const B3 = id(7);
const M1 = id(30), M2 = id(31), M3 = id(32), M4 = id(33), M6 = id(35), M7 = id(36), M8 = id(37);
const user = (n) => id(100 + n);
const U = { [M1]: user(30), [M2]: user(31), [M3]: user(32), [M4]: user(33), [M6]: user(35), [M7]: user(36), [M8]: user(37), [M0]: other };
const SERVICE = id(50), CLIENT = id(60);
const ZERO = '00000000-0000-0000-0000-000000000000';
const W = { mon: '2099-01-05', wed: '2099-01-07', thu: '2099-01-08' };
const N = { mon: '2099-01-12', tue: '2099-01-13', wed: '2099-01-14', thu: '2099-01-15', fri: '2099-01-16', sat: '2099-01-17', sun: '2099-01-18' };

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hours = (start = '09:00', end = '18:00') => ({ intervals: [{ start, end }], breaks: [] });
const off = { intervals: [], breaks: [] };
const week = (days = {}) => JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, days[i + 1] ?? hours()])));

await withSchedulePostgres('kezek-day-off', async (sql) => {
    await setupScheduleFixture(sql);
    // Production columns and foreign keys the feature relies on (names, cascades, bookings -> branches KEY SHARE).
    await sql(`
alter table businesses add column name text default 'Biz';
alter table branches add column name text, add column created_at timestamptz default now();
alter table staff add column full_name text, add column created_at timestamptz default now();
update branches set name = 'Филиал ' || right(id::text, 1);
update staff set full_name = 'Мастер 0';
alter table branches add constraint branches_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff add constraint staff_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff add constraint staff_branch_id_fkey foreign key (branch_id) references branches(id) on delete cascade;
alter table staff_time_off add constraint staff_time_off_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff_time_off add constraint staff_time_off_staff_id_fkey foreign key (staff_id) references staff(id) on delete cascade;
alter table branch_working_hours add constraint branch_working_hours_branch_id_fkey foreign key (branch_id) references branches(id) on delete cascade;
alter table bookings add constraint bookings_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table bookings add constraint bookings_branch_id_fkey foreign key (branch_id) references branches(id) on delete cascade;
alter table bookings add constraint bookings_staff_id_fkey foreign key (staff_id) references staff(id) on delete restrict;
alter table staff_schedule_versions add constraint staff_schedule_versions_staff_id_fkey foreign key (staff_id) references staff(id) on delete cascade;
`);
    // private.tenant_reference_guard as the chain defines it (20261118110000).
    await sql(liveFunctionSql('private.tenant_reference_guard()'));
    await sql(await migration('20261224090000_staff_day_off.sql'));
    await sql(await migration('20261224090100_staff_day_off_rpcs.sql'));
    await sql(await migration('20261224100000_day_off_perf.sql'));
    // 20261231280000: create_staff_absence with p_close_with_bookings.
    await sql(await closeDayCommand());
    // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
    await applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    // 20261231330000: who decides days off, without the retired role manager.
    await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
    // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
    await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
    // 20261231340000: the second copy of the plan takes the last saved of the weeks that have started.
    await applyMigrationFunctionsWhereExist(sql, '20261231340000_schedule_last_save_wins.sql');
    // 20261231350100: both copies count a shift cycle's days from its start.
    await applyMigrationFunctionsWhereExist(sql, '20261231350100_schedule_cycle_days.sql');
    // The test clock (the chain's private.day_off_now() is now()).
    await sql(`create table private.test_clock(t timestamptz);
insert into private.test_clock values (null);
create or replace function private.day_off_now() returns timestamptz
    language sql stable set search_path = pg_catalog as $$ select coalesce((select t from private.test_clock), now()) $$;`);
    const clock = (local) => sql(`update private.test_clock set t = '${local}+06'`);

    const version = (who, where, kind, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by) values('${who}','${biz}','${where}','${kind}','${from}','${days}',${revision},'${owner}');`;
    await sql(`
insert into branches(id,biz_id,is_active,name) values ('${B3}','${biz}',true,'Филиал 3');
insert into branch_working_hours(biz_id,branch_id,day_of_week,intervals,breaks)
    select '${biz}','${B3}',d,case when d = 5 then '[]'::jsonb else '[{"start":"08:00","end":"20:00"}]'::jsonb end,'[]' from generate_series(0,6) d;
insert into staff(id,biz_id,branch_id,user_id,is_active,full_name) values
    ('${M1}','${biz}','${B1}','${U[M1]}',true,'Айбек'), ('${M2}','${biz}','${B2}','${U[M2]}',true,'Бека'),
    ('${M3}','${biz}','${B1}','${U[M3]}',true,'Азамат'), ('${M4}','${biz}','${B3}','${U[M4]}',true,'Нурлан'),
    ('${M6}','${biz}','${B3}','${U[M6]}',true,'Фиксированный'), ('${M7}','${biz}','${B3}','${U[M7]}',true,'Без графика'),
    ('${M8}','${biz}','${B3}','${U[M8]}',true,'Остаток');
${version(M1, B1, 'week', '2099-01-01', week(), 1)}
${version(M1, B2, 'day', N.wed, JSON.stringify({ day: hours() }), 2)}
${version(M2, B2, 'week', '2099-01-01', week(), 1)}
${version(M3, B1, 'week', '2099-01-01', week(), 1)}
${version(M4, B3, 'week', '2099-01-01', week(), 1)}
${version(M6, B3, 'week', '2099-01-01', week({ 4: off, 5: off }), 1)}
${version(M8, B3, 'week', '2099-01-01', week({ 6: off }), 1)}
insert into roles(key) values ('owner'), ('manager'), ('client');
insert into profiles(id, full_name) values ('${owner}', 'Владелец'), ('${CLIENT}', 'Клиент Профиль');
insert into services(id,biz_id,branch_id,name_ru,duration_min) values ('${SERVICE}','${biz}','${B1}','Стрижка',60);
`);

    const one = async (expression, role = 'service_role') => {
        const out = await sql(`set role ${role}; select (${expression})::text;`);
        return JSON.parse(out.split(/\r?\n/).pop());
    };
    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const claim = (actor, who, day, mode = 'self', force = false) =>
        one(`claim_day_off('${actor}','${biz}','${who}','${day}','${mode}',${force})`);
    const pick = (who, day) => claim(U[who], who, day);
    const assign = (who, day, force = false) => claim(owner, who, day, 'manager', force);
    const raises = (statement, code, message) =>
        assert.rejects(sql(`\\set VERBOSITY verbose\nset role service_role; ${statement};`), new RegExp(`${code}: ${message}`));
    const reset = () => sql(`delete from staff_time_off; delete from staff_day_off_log; delete from day_off_notification_outbox;
delete from staff_day_off_profile; delete from bookings; update staff set is_active = true;`);
    const settings = (enabled, mode = 'pick', quota = 1) =>
        one(`update_day_off_settings('${owner}','${biz}',${enabled},'${mode}',${quota}::smallint)`);
    const log = async () => JSON.parse(await value(`select coalesce(jsonb_agg(jsonb_build_object('action',action,'staff',staff_id,'day',day,'actor',actor,
        'manager',actor_is_manager,'frozen',frozen,'forced',forced) order by id),'[]')::text from staff_day_off_log`));
    const outbox = async () => JSON.parse(await value(`select coalesce(jsonb_agg(jsonb_build_object('event',event,'key',dedupe_key,
        'to',recipient_user_ids,'payload',payload) order by created_at, dedupe_key),'[]')::text from day_off_notification_outbox`));

    // ------------------------------------------------------------ grants
    const tables = ['day_off_settings', 'staff_day_off_profile', 'day_off_branch_locks', 'staff_day_off_claims', 'day_off_places',
        'staff_day_off_log', 'day_off_notification_outbox'];
    assert.equal(await value(`select count(*) from pg_class where relname = any(array['${tables.join("','")}']) and relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = pg_class.oid)`), String(tables.length));
    assert.equal(await value(`select count(*) from unnest(array['${tables.join("','")}']) t cross join unnest(array['anon','authenticated','public']) r
        where has_table_privilege(case when r = 'public' then 'anon' else r end, 'public.' || t, 'select,insert,update,delete,truncate,references,trigger')`), '0');
    assert.equal(await value(`select string_agg(p, ',' order by p) from unnest(array['select','insert','update','delete']) p
        where has_table_privilege('service_role','public.staff_day_off_log',p)`), 'insert,select');
    const rpcs = await value(`select string_agg(p.oid::regprocedure::text, ';' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (p.proname like '%day_off%' or p.proname = 'create_staff_absence')`);
    assert.equal(rpcs.split(';').length, 13, rpcs);
    assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where (n.nspname = 'public' and (p.proname like '%day_off%' or p.proname = 'create_staff_absence'))
          and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
               or not has_function_privilege('service_role', p.oid, 'execute') or not p.prosecdef
               or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
               or not exists (select 1 from unnest(p.proconfig) c where c = 'lock_timeout=5s')
               or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))`), '0');
    assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and (p.proname like 'day_off%' or p.proname = 'schedule_planned_days')
          and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
               or has_function_privilege('service_role', p.oid, 'execute'))`), '0');

    // ------------------------------------------------------------ feature off
    await clock('2099-01-05 10:00');
    assert.deepEqual(await pick(M2, N.tue), { ok: false, error: 'DAY_OFF_DISABLED' });
    const plain = await one(`create_staff_absence('${owner}','${biz}','${M2}','${N.tue}','${N.wed}','  отпуск  ')`);
    assert.equal(plain.ok, true);
    assert.equal(plain.reason, 'отпуск');
    assert.equal(plain.kind, 'absence');
    assert.deepEqual(plain.over_rule_days, []);
    assert.equal(await value('select count(*) from day_off_branch_locks l where false'), '0');
    // «Закрыть и решить позже» (20261231280000): only with the parameter, and only for a manager.
    const visit = (who, where) => sql(`insert into bookings(biz_id,branch_id,service_id,staff_id,start_at,end_at,status) values('${biz}','${where}','${SERVICE}','${who}','${N.fri} 10:00+06','${N.fri} 11:00+06','confirmed')`);
    await visit(M1, B1);
    await raises(`select create_staff_absence('${owner}','${biz}','${M1}','${N.fri}','${N.fri}',null)`, 'P0001', 'SCHEDULE_BOOKING_CONFLICT');
    await raises(`select create_staff_absence('${U[M1]}','${biz}','${M1}','${N.fri}','${N.fri}',null,false,true)`, '42501', 'DAY_OFF_FORBIDDEN');
    const closed = await one(`create_staff_absence('${owner}','${biz}','${M1}','${N.fri}','${N.fri}',null,false,true)`);
    assert.equal(closed.ok, true);
    assert.equal(closed.open_bookings, 1);
    await assert.rejects(visit(M1, B1), /SCHEDULE_OUTSIDE_WORKING_HOURS|no_overlap/);
    assert.equal(plain.open_bookings, 0);
    await reset();
    const enabled = await settings(true);
    assert.deepEqual(enabled, { enabled: true, opens_at: '10:00', default_mode: 'pick', default_quota: 1 });

    // ------------------------------------------------------------ raised codes
    await raises(`select claim_day_off('${U[M2]}','${biz}','${M2}','${N.tue}','boss',false)`, '22023', 'DAY_OFF_INVALID');
    await raises(`select claim_day_off('${U[M2]}','${biz}','${M2}','${N.tue}','self',true)`, '22023', 'DAY_OFF_INVALID');
    await raises(`select claim_day_off('${U[M3]}','${biz}','${M2}','${N.tue}','self',false)`, '42501', 'DAY_OFF_FORBIDDEN');
    await raises(`select claim_day_off('${U[M3]}','${biz}','${M2}','${N.tue}','manager',false)`, '42501', 'DAY_OFF_FORBIDDEN');
    await raises(`select claim_day_off('${owner}','${biz}','${id(99)}','${N.tue}','manager',false)`, 'P0002', 'DAY_OFF_NOT_FOUND');
    await raises(`select day_off_board('${U[M3]}','${biz}','${M2}')`, '42501', 'DAY_OFF_FORBIDDEN');
    await raises(`select day_off_team_board('${owner}','${biz}','${N.tue}')`, '22023', 'DAY_OFF_INVALID');
    await raises(`select set_day_off_profile('${owner}','${biz}',array['${id(99)}']::uuid[],true,'pick',false,null)`, 'P0002', 'DAY_OFF_NOT_FOUND');
    await assert.rejects(sql(`set role anon; select claim_day_off('${U[M2]}','${biz}','${M2}','${N.tue}','self',false);`), /permission denied/);
    await assert.rejects(sql(`set role authenticated; select * from staff_day_off_claims;`), /permission denied/);

    // ------------------------------------------------------------ window and freeze
    await clock('2099-01-05 09:59');
    let r = await pick(M2, N.tue);
    assert.deepEqual(r, { ok: false, error: 'DAY_OFF_NOT_OPEN', opens_at: '2099-01-05T04:00:00+00:00' });
    await clock('2099-01-05 10:00');
    assert.deepEqual(await pick(M2, W.wed), { ok: false, error: 'DAY_OFF_FROZEN', freezes_at: '2099-01-04T18:00:00+00:00' });
    assert.deepEqual(await pick(M2, '2099-01-19'), { ok: false, error: 'DAY_OFF_NOT_OPEN', opens_at: '2099-01-12T04:00:00+00:00' });
    assert.deepEqual(await pick(M2, '2099-01-04'), { ok: false, error: 'DAY_OFF_PAST' });
    assert.deepEqual(await assign(M2, '2099-01-04'), { ok: false, error: 'DAY_OFF_PAST' });
    const board0 = await one(`day_off_board('${U[M2]}','${biz}','${M2}')`);
    assert.deepEqual(board0.window, {
        now: '2099-01-05T04:00:00+00:00', time_zone: 'Asia/Bishkek', today: '2099-01-05', current_week_start: '2099-01-05',
        next_week_start: '2099-01-12', opens_at: '2099-01-05T04:00:00+00:00', is_open: true, freezes_at: '2099-01-11T18:00:00+00:00',
    });

    // ------------------------------------------------------------ the owner's example (groups)
    r = await pick(M2, N.tue);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.repeat, false);
    assert.equal(r.frozen, false);
    assert.deepEqual(r.group_branch_ids, [B1, B2]);
    const tuesday = r.claim_id;
    assert.deepEqual(await pick(M2, N.tue), { ...r, repeat: true });
    assert.equal(await value(`select string_agg(branch_id::text, ',' order by branch_id) from day_off_places where claim_id = '${tuesday}'`), `${B1},${B2}`);
    assert.equal(await value(`select kind || ' ' || date_from || ' ' || (cancelled_at is null) from staff_time_off t join staff_day_off_claims c on c.time_off_id = t.id where c.id = '${tuesday}'`),
        `day_off ${N.tue} true`);
    const taken = { ok: false, error: 'DAY_OFF_TAKEN', occupants: [{ staff_id: M2, name: 'Бека', kind: 'picked', branch_id: B2, branch_name: 'Филиал 6', forced: false }] };
    assert.deepEqual(await pick(M1, N.tue), taken, 'master 1 works in branches 1 and 2');
    assert.deepEqual(await pick(M3, N.tue), taken, 'every master of branch 1 is refused');
    r = await pick(M4, N.tue);
    assert.equal(r.ok, true, 'branch 3 is not linked');
    assert.deepEqual(r.group_branch_ids, [B3]);
    assert.equal(await value(`select string_agg(group_key, ';' order by group_key) from (select distinct group_key from private.day_off_groups('${biz}','${N.mon}')) g`),
        [[B1, B2].join(','), B3].sort().join(';'));
    // Week-scoped: in W the day version of master 1 in branch 2 does not exist, branches 1 and 2 are apart.
    assert.equal(await value(`select count(distinct group_key) from private.day_off_groups('${biz}','${W.mon}')`), '3');
    // A transitive chain: Нурлан (branch 3) works one day in branch 2, so 1-2-3 is one group in W+1.
    await sql(version(M4, B2, 'day', N.sun, JSON.stringify({ day: hours() }), 2));
    assert.equal(await value(`select count(distinct group_key) || ' ' || min(group_key) from private.day_off_groups('${biz}','${N.mon}')`),
        `1 ${[B1, B2, B3].sort().join(',')}`);
    // ... and the earlier claims are now a conflict on Tuesday of the merged group.
    let team = await one(`day_off_team_board('${owner}','${biz}','${N.mon}')`);
    assert.equal(team.groups.length, 1);
    assert.deepEqual(team.conflicts.map((c) => [c.date, c.occupants.map((o) => o.name).sort()]), [[N.tue, ['Бека', 'Нурлан']]]);
    const conflictClaim = team.conflicts[0].occupants.find((o) => o.staff_id === M4).claim_id;
    assert.ok(conflictClaim);
    assert.equal(team.groups[0].via.map((v) => v.name).sort().join(','), 'Айбек,Нурлан');
    // Keep over the rule: forced, places freed, conflict gone, logged.
    assert.deepEqual(await one(`keep_day_off_over_rule('${owner}','${biz}','${conflictClaim}')`), { ok: true, claim_id: conflictClaim });
    team = await one(`day_off_team_board('${owner}','${biz}','${N.mon}')`);
    assert.deepEqual(team.conflicts, []);
    assert.equal(team.groups[0].days.find((d) => d.date === N.tue).occupants.length, 2);
    assert.equal(await value(`select count(*) from day_off_places where claim_id = '${conflictClaim}'`), '0');
    assert.equal(await value(`select forced from staff_day_off_claims where id = '${conflictClaim}'`), 't');
    // A split leaves Бека's place in branch 1 (conservative): Азамат still sees Tuesday taken.
    await sql(`delete from staff_schedule_versions where staff_id = '${M4}' and kind = 'day'`);
    assert.deepEqual(await pick(M3, N.tue), taken);
    assert.deepEqual((await log()).map((e) => e.action), ['settings_changed', 'picked', 'picked', 'kept_over_rule']);
    await reset();

    // ------------------------------------------------------------ first come first served
    for (const day of [N.mon, N.wed, N.thu]) {
        const results = await Promise.all([pick(M2, day), pick(M3, day)]);
        assert.equal(results.filter((x) => x.ok).length, 1, `${day}: ${JSON.stringify(results)}`);
        const loser = results.find((x) => !x.ok);
        assert.equal(loser.error, 'DAY_OFF_TAKEN');
        await sql(`delete from staff_time_off`);
    }
    // The place index refuses a second place in a branch and day even past the RPC.
    r = await pick(M2, N.mon);
    await assert.rejects(sql(`insert into staff_time_off(biz_id,staff_id,date_from,date_to,kind,created_by) values ('${biz}','${M4}','${N.mon}','${N.mon}','day_off','${owner}');
        insert into staff_day_off_claims(biz_id,staff_id,day,status,source,time_off_id,created_by)
            select '${biz}','${M4}','${N.mon}','active','self',id,'${owner}' from staff_time_off where staff_id = '${M4}';
        insert into day_off_places(claim_id,biz_id,branch_id,day) select id,'${biz}','${B1}','${N.mon}' from staff_day_off_claims where staff_id = '${M4}';`),
    /day_off_places_branch_day/);
    // Tenant guard on places and claims.
    await sql(`insert into businesses(id, owner_id, tz) values ('${id(90)}', '${owner}', 'Asia/Bishkek'); insert into branches(id,biz_id,name) values ('${id(91)}','${id(90)}','Чужой');`);
    await assert.rejects(sql(`insert into day_off_places(claim_id,biz_id,branch_id,day) values ('${r.claim_id}','${biz}','${id(91)}','${N.mon}')`), /TENANT_REFERENCE_MISMATCH/);
    await reset();

    // ------------------------------------------------------------ lock order and races
    let racer = 0;
    // Runs `first` in a transaction that stays open until `second` is blocked on a lock or has finished (at most
    // `timeout` s), then reports which one it saw and commits. The database decides, not process timings:
    // docker exec start-up under load made wall-clock checks flaky.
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
        const started = Date.now();
        const b = sql(`set application_name='${name}_b'; set role service_role; ${second}; select pg_sleep(0.1);`);
        b.catch(() => {});
        const results = await Promise.allSettled([a, b]);
        for (const x of results) {
            assert.ok(!(x.status === 'rejected' && /deadlock detected/.test(String(x.reason?.message))), 'deadlock (40P01)');
        }
        assert.equal(results[0].status, 'fulfilled', String(results[0].reason?.message));
        const blocked = String(results[0].value).split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('BLOCKED='));
        // waited: the second session was blocked on a lock the first one held.
        return { a: results[0], b: results[1], waited: blocked === 'BLOCKED=true', ms: Date.now() - started };
    }
    const lastJson = (settled) => JSON.parse(String(settled.value).split(/\r?\n/).filter((l) => l.startsWith('{')).pop());
    const booking = (who, where, day, from = '10:00', to = '11:00', extra = '') =>
        `insert into bookings(biz_id,branch_id,service_id,staff_id,status,start_at,end_at,client_name,client_id) values('${biz}','${where}','${SERVICE}','${who}','confirmed','${day} ${from}+06','${day} ${to}+06',${extra || "'Клиент'"},null)`;

    // A claim holds the master's row: a booking for that day waits, then meets the day off.
    let x = await race(`select claim_day_off('${U[M3]}','${biz}','${M3}','${N.sat}','self',false)`, `set role postgres; ${booking(M3, B1, N.sat)}`);
    assert.equal(x.a.status, 'fulfilled');
    assert.equal(x.b.status, 'rejected');
    assert.match(String(x.b.reason.message), /SCHEDULE_OUTSIDE_WORKING_HOURS/);
    assert.ok(x.waited, `the booking waited for the claim (${x.ms} ms)`);
    // A booking in flight holds the row: the claim waits, then sees it.
    x = await race(`set role postgres; ${booking(M1, B1, N.sun)}`, `select claim_day_off('${U[M1]}','${biz}','${M1}','${N.sun}','self',false)::text`);
    assert.equal(x.a.status, 'fulfilled');
    const hb = lastJson(x.b);
    assert.equal(hb.error, 'DAY_OFF_HAS_BOOKINGS');
    assert.deepEqual(hb.bookings.map((b) => [b.service_name, b.client_name, b.start_at]), [['Стрижка', 'Клиент', `${N.sun}T04:00:00+00:00`]]);
    // A booking of another master in another branch of the group (KEY SHARE on that branch) does not block a claim.
    x = await race(`set role postgres; ${booking(M2, B2, N.fri)}`, `select claim_day_off('${U[M1]}','${biz}','${M1}','${N.fri}','self',false)::text`);
    assert.equal(lastJson(x.b).ok, true, JSON.stringify(lastJson(x.b)));
    assert.ok(!x.waited, `no wait (${x.ms} ms)`);
    await reset();
    // Vacation first: the claim waits for every lock row of the business, then sees the absence.
    x = await race(`select create_staff_absence('${owner}','${biz}','${M2}','${N.thu}','${N.thu}','больничный секрет')`,
        `select claim_day_off('${U[M3]}','${biz}','${M3}','${N.thu}','self',false)::text`);
    assert.ok(x.waited, 'the claim waited for the vacation');
    r = lastJson(x.b);
    assert.equal(r.error, 'DAY_OFF_TAKEN');
    assert.deepEqual(r.occupants.map((o) => [o.name, o.kind]), [['Бека', 'absence']]);
    assert.ok(!JSON.stringify(r).includes('секрет'));
    // Claim first: the vacation waits, then warns.
    x = await race(`select claim_day_off('${U[M3]}','${biz}','${M3}','${N.fri}','self',false)`,
        `select create_staff_absence('${owner}','${biz}','${M2}','${N.fri}','${N.sat}',null)::text`);
    r = lastJson(x.b);
    assert.equal(r.error, 'DAY_OFF_OCCUPIED');
    assert.deepEqual(r.days.map((d) => [d.date, d.occupants.map((o) => o.name)]), [[N.fri, ['Азамат']]]);
    // Confirmed over the rule: inserted, logged.
    r = await one(`create_staff_absence('${owner}','${biz}','${M2}','${N.fri}','${N.sat}',null,true)`);
    assert.equal(r.ok, true);
    assert.deepEqual(r.over_rule_days, [N.fri]);
    assert.equal((await log()).filter((e) => e.action === 'absence_over_rule').length, 1);
    // The master's own picked day inside a vacation.
    assert.deepEqual(await one(`create_staff_absence('${owner}','${biz}','${M3}','${N.thu}','${N.sat}',null,true)`),
        { ok: false, error: 'DAY_OFF_OVERLAP', days: [N.fri] });
    await reset();
    // Deactivation of the same master waits for the claim, then releases it (auto_released, system actor).
    x = await race(`select claim_day_off('${U[M3]}','${biz}','${M3}','${N.wed}','self',false)`,
        `set role postgres; update staff set is_active = false where id = '${M3}'`);
    assert.equal(x.b.status, 'fulfilled');
    assert.equal(await value(`select status || ' ' || close_reason || ' ' || (closed_by is null) from staff_day_off_claims where staff_id = '${M3}'`), 'released staff_inactive true');
    assert.equal(await value(`select cancelled_by from staff_time_off where staff_id = '${M3}'`), ZERO);
    assert.equal(await value(`select count(*) from day_off_places`), '0');
    assert.deepEqual((await log()).map((e) => [e.action, e.actor]), [['picked', U[M3]], ['auto_released', null]]);
    await reset();
    // DAY_OFF_STALE: the group grows (a day version links branch 3 to 1+2) while the claim waits for the master's row.
    x = await race(`set role postgres; select 1 from staff where id = '${M4}' for update; ${version(M8, B1, 'day', N.mon, JSON.stringify({ day: hours() }), 5)}`,
        `select claim_day_off('${U[M4]}','${biz}','${M4}','${N.wed}','self',false)::text`);
    assert.deepEqual(lastJson(x.b), { ok: false, error: 'DAY_OFF_STALE' });
    r = await pick(M4, N.wed);
    assert.equal(r.ok, true, 'the retry in a new transaction sees the new group');
    assert.deepEqual(r.group_branch_ids, [B1, B2, B3].sort());
    await sql(`delete from staff_schedule_versions where staff_id = '${M8}' and kind = 'day'`);
    await reset();

    // ------------------------------------------------------------ quota, bookings, modes, regular days off
    assert.equal((await pick(M2, N.tue)).ok, true);
    assert.deepEqual(await pick(M2, N.thu), { ok: false, error: 'DAY_OFF_QUOTA', quota: 1, used: 1, week_start: N.mon });
    assert.deepEqual(await assign(M2, N.thu), { ok: false, error: 'DAY_OFF_QUOTA', quota: 1, used: 1, week_start: N.mon });
    r = await assign(M2, N.thu, true);
    assert.equal(r.ok, true);
    assert.equal(r.forced, true);
    assert.equal(await value(`select count(*) from day_off_places where claim_id = '${r.claim_id}'`), '0');
    // Over a taken day: refused without force, forced with it.
    assert.equal((await assign(M1, N.tue)).error, 'DAY_OFF_TAKEN');
    r = await assign(M1, N.tue, true);
    assert.equal(r.forced, true);
    // Bookings are never forced.
    await sql(booking(M3, B1, N.fri, '10:00', '11:00', 'null') + `; update bookings set client_id = '${CLIENT}' where staff_id = '${M3}'`);
    assert.deepEqual(await pick(M3, N.fri), { ok: false, error: 'DAY_OFF_HAS_BOOKINGS',
        bookings: [{ id: await value(`select id from bookings where staff_id = '${M3}'`), start_at: `${N.fri}T04:00:00+00:00`,
            end_at: `${N.fri}T05:00:00+00:00`, service_name: 'Стрижка', client_name: 'Клиент Профиль' }] });
    assert.equal((await assign(M3, N.fri, true)).error, 'DAY_OFF_HAS_BOOKINGS');
    // Not a working day: no schedule, an absence, a closed branch.
    assert.deepEqual(await claim(other, M0, N.wed), { ok: false, error: 'DAY_OFF_NOT_WORKING_DAY', source: 'unconfigured' });
    assert.deepEqual(await pick(M4, N.fri), { ok: false, error: 'DAY_OFF_NOT_WORKING_DAY', source: 'week' });
    // Fixed mode: no picking; quota 0 is the same.
    await one(`set_day_off_profile('${owner}','${biz}',array['${M6}','${M7}']::uuid[],true,'fixed',false,null)`);
    assert.deepEqual(await pick(M6, N.mon), { ok: false, error: 'DAY_OFF_MODE_FIXED', mode: 'fixed', quota: 1 });
    await one(`set_day_off_profile('${owner}','${biz}',array['${M4}']::uuid[],false,null,true,0::smallint)`);
    assert.deepEqual(await pick(M4, N.mon), { ok: false, error: 'DAY_OFF_MODE_FIXED', mode: 'pick', quota: 0 });
    await one(`set_day_off_profile('${owner}','${biz}',array['${M4}']::uuid[],false,null,true,null)`);
    // Regular days off occupy: fixed master's Thursday (branch 3 open); not Friday (branch 3 closed); the
    // master without a schedule never; a pick master's leftover Saturday does (D1).
    const occ = async (day) => value(`select coalesce(string_agg(s.full_name || ':' || o.kind, ',' order by s.full_name), '-')
        from private.day_off_occupants('${biz}','${N.mon}','${B3}','${day}') o join staff s on s.id = o.staff_id`);
    assert.equal(await occ(N.thu), 'Фиксированный:fixed');
    assert.equal(await occ(N.fri), '-');
    assert.equal(await occ(N.sat), 'Остаток:fixed');
    assert.equal(await occ(N.mon), '-');
    assert.deepEqual((await pick(M4, N.thu)).occupants.map((o) => [o.name, o.kind]), [['Фиксированный', 'fixed']]);
    assert.deepEqual((await pick(M4, N.sat)).occupants.map((o) => [o.name, o.kind]), [['Остаток', 'fixed']]);
    team = await one(`day_off_team_board('${owner}','${biz}','${N.mon}')`);
    const staffRow = (who) => team.staff.find((s) => s.staff_id === who);
    assert.equal(staffRow(M8).has_fixed_days_off, true);
    assert.equal(staffRow(M6).has_fixed_days_off, false, 'fixed mode is not flagged');
    assert.equal(staffRow(M4).has_fixed_days_off, false);
    assert.deepEqual([staffRow(M6).mode, staffRow(M6).mode_is_default, staffRow(M2).mode, staffRow(M2).mode_is_default], ['fixed', false, 'pick', true]);
    assert.equal(team.groups.find((g) => g.key === B3).days.find((d) => d.date === N.fri).branch_closed, true);
    // Changing the mode leaves existing claims alone.
    assert.equal((await pick(M4, N.mon)).ok, true);
    await one(`set_day_off_profile('${owner}','${biz}',array['${M4}']::uuid[],true,'fixed',false,null)`);
    assert.equal(await value(`select count(*) from staff_day_off_claims where staff_id = '${M4}' and status = 'active'`), '1');
    assert.deepEqual((await log()).filter((e) => e.action.endsWith('_changed')).map((e) => e.action), ['mode_changed', 'mode_changed', 'quota_changed', 'quota_changed', 'mode_changed']);
    await reset();

    // ------------------------------------------------------------ manager: frozen week, release, cancel, R4, logs and outbox
    r = await assign(M3, W.thu);
    assert.equal(r.ok, true);
    assert.equal(r.frozen, true);
    let events = await outbox();
    assert.deepEqual(events.map((e) => [e.event, e.key, e.to]).sort(), [
        ['assigned_by_manager', `assigned:${r.claim_id}`, [U[M3]]],
        ['frozen_week_changed', `frozen:${r.claim_id}:assigned`, [U[M3]]],
    ]);
    assert.deepEqual(events.find((e) => e.event === 'frozen_week_changed').payload, { day: W.thu, staffId: M3, action: 'assigned' });
    // The master cannot cancel in the frozen week; the manager can, logged as frozen.
    assert.equal((await one(`cancel_day_off('${U[M3]}','${biz}','${M3}','${r.claim_id}')`)).error, 'DAY_OFF_FROZEN');
    assert.deepEqual(await one(`release_day_off('${owner}','${biz}','${r.claim_id}')`), { ok: true, claim_id: r.claim_id, day: W.thu });
    assert.deepEqual(await one(`release_day_off('${owner}','${biz}','${r.claim_id}')`), { ok: false, error: 'DAY_OFF_NOT_FOUND' });
    assert.deepEqual(await one(`keep_day_off_over_rule('${owner}','${biz}','${r.claim_id}')`), { ok: false, error: 'DAY_OFF_NOT_FOUND' });
    assert.deepEqual(await one(`cancel_day_off('${U[M3]}','${biz}','${M3}','${id(98)}')`), { ok: false, error: 'DAY_OFF_NOT_FOUND' });
    assert.deepEqual((await log()).map((e) => [e.action, e.frozen, e.manager]), [['assigned', true, true], ['released', true, true]]);
    events = await outbox();
    assert.deepEqual(events.filter((e) => e.key.includes(':released') || e.key.startsWith('released:')).map((e) => e.event).sort(), ['frozen_week_changed', 'released_by_manager']);
    assert.equal(events.length, 4, 'no day_freed for a day of the frozen week');
    // Release in the open W+1 also tells the group: pick-mode masters working that day with quota left.
    r = await assign(M3, N.wed);
    await pick(M1, N.mon); // Айбек has used his quota: not told.
    await one(`release_day_off('${owner}','${biz}','${r.claim_id}')`);
    const freed = (await outbox()).find((e) => e.event === 'day_freed');
    assert.deepEqual(freed.payload, { day: N.wed, weekStart: N.mon, staffId: M3 });
    assert.deepEqual(freed.to, [U[M2]], 'Мастер 0 does not work that day, Айбек has no quota left');
    await reset();
    // The master cancels in the open W+1 until Sunday 23:59; Monday 00:00 freezes it.
    r = await pick(M2, N.tue);
    await clock('2099-01-11 23:59');
    const cancelled = await one(`cancel_day_off('${U[M2]}','${biz}','${M2}','${r.claim_id}')`);
    assert.deepEqual(cancelled, { ok: true, claim_id: r.claim_id, day: N.tue });
    assert.equal(await value(`select close_reason from staff_day_off_claims where id = '${r.claim_id}'`), 'self');
    await clock('2099-01-05 10:00');
    r = await pick(M2, N.tue);
    await clock('2099-01-12 00:00');
    assert.deepEqual(await one(`cancel_day_off('${U[M2]}','${biz}','${M2}','${r.claim_id}')`),
        { ok: false, error: 'DAY_OFF_FROZEN', freezes_at: '2099-01-11T18:00:00+00:00' });
    assert.deepEqual(await pick(M3, '2099-01-20'), { ok: false, error: 'DAY_OFF_NOT_OPEN', opens_at: '2099-01-12T04:00:00+00:00' });
    await clock('2099-01-05 10:00');
    // R4: the old PATCH cancels the time-off row directly; the trigger closes the claim and logs it.
    await sql(`update staff_time_off set cancelled_at = now(), cancelled_by = '${owner}' where id = (select time_off_id from staff_day_off_claims where id = '${r.claim_id}')`);
    assert.equal(await value(`select status || ' ' || close_reason || ' ' || closed_by from staff_day_off_claims where id = '${r.claim_id}'`), `released time_off_cancelled ${owner}`);
    assert.equal(await value(`select count(*) from day_off_places where claim_id = '${r.claim_id}'`), '0');
    assert.deepEqual((await log()).pop(), { action: 'released', staff: M2, day: N.tue, actor: owner, manager: true, frozen: false, forced: false });
    await reset();

    // ------------------------------------------------------------ boards
    await sql(`insert into staff_time_off(biz_id,staff_id,date_from,date_to,reason,created_by) values ('${biz}','${M2}','${N.thu}','${N.thu}','больничный секрет','${owner}')`);
    r = await pick(M3, N.tue);
    await sql(booking(M3, B1, N.wed));
    const board = await one(`day_off_board('${U[M3]}','${biz}','${M3}')`);
    const text = JSON.stringify(board);
    assert.ok(!text.includes('reason') && !text.includes('секрет'), 'no absence reason on the board');
    assert.deepEqual([board.enabled, board.mode, board.quota_per_week], [true, 'pick', 1]);
    const [thisWeek, nextWeek] = board.weeks;
    assert.deepEqual([thisWeek.week_start, thisWeek.editable, nextWeek.week_start, nextWeek.editable, nextWeek.used], [W.mon, false, N.mon, true, 1]);
    assert.deepEqual(nextWeek.group.branches.map((b) => b.id), [B1, B2]);
    assert.deepEqual(nextWeek.group.via.map((v) => v.name), ['Айбек']);
    assert.equal(thisWeek.group.via.length, 0);
    const state = (wk, day) => wk.days.find((d) => d.date === day);
    assert.equal(state(thisWeek, W.mon).state, 'frozen');
    assert.equal(state(nextWeek, N.tue).state, 'mine');
    assert.equal(state(nextWeek, N.tue).can_cancel, true);
    assert.equal(state(nextWeek, N.wed).state, 'has_bookings');
    assert.equal(state(nextWeek, N.wed).bookings_count, 1);
    assert.equal(state(nextWeek, N.thu).state, 'taken');
    assert.deepEqual(state(nextWeek, N.thu).occupants.map((o) => [o.name, o.kind]), [['Бека', 'absence']]);
    assert.equal(state(nextWeek, N.mon).state, 'free');
    assert.equal(state(nextWeek, N.mon).can_pick, false, 'quota used');
    assert.equal(nextWeek.days.length, 7);
    const boardM4 = await one(`day_off_board('${owner}','${biz}','${M4}')`);
    assert.equal(state(boardM4.weeks[1], N.fri).state, 'not_working');
    assert.equal(state(boardM4.weeks[1], N.mon).can_pick, true);
    await clock('2099-01-05 09:00');
    assert.equal(state((await one(`day_off_board('${U[M4]}','${biz}','${M4}')`)).weeks[1], N.mon).state, 'not_open');
    await clock('2099-01-07 12:00');
    assert.equal(state((await one(`day_off_board('${U[M4]}','${biz}','${M4}')`)).weeks[0], W.mon).state, 'past');
    await clock('2099-01-05 10:00');
    // Over rule on the master board: two occupants (one forced).
    await assign(M1, N.thu, true);
    assert.equal(state((await one(`day_off_board('${U[M3]}','${biz}','${M3}')`)).weeks[1], N.thu).state, 'over_rule');
    team = await one(`day_off_team_board('${owner}','${biz}','${N.mon}')`);
    assert.ok(!JSON.stringify(team).includes('секрет'));
    assert.deepEqual(team.conflicts, [], 'a forced day is not a conflict');
    assert.deepEqual(team.settings, { enabled: true, opens_at: '10:00', default_mode: 'pick', default_quota: 1 });
    assert.ok(team.groups.find((g) => g.key === [B1, B2].join(',')).days.find((d) => d.date === N.thu).occupants.every((o) => 'claim_id' in o));
    // The log page of W+1: newest first, cursor.
    let page = await one(`day_off_log_page('${owner}','${biz}','${N.mon}',null,2)`);
    assert.equal(page.items.length, 2);
    assert.ok(page.next_before);
    assert.deepEqual(page.items.map((i) => i.action), ['assigned', 'picked']);
    assert.equal(page.items[0].actor_name, 'Владелец');
    assert.equal(page.items[1].actor_name, 'Азамат');
    page = await one(`day_off_log_page('${owner}','${biz}','${N.mon}',${page.next_before},2)`);
    assert.deepEqual(page.items.map((i) => i.action), []);
    await reset();

    // ------------------------------------------------------------ outbox worker, quiet hours, weekly summary
    await clock('2099-01-05 23:00');
    r = await assign(M3, N.tue);
    assert.equal(await value(`select round(extract(epoch from next_attempt_at - created_at) / 3600) from day_off_notification_outbox where dedupe_key = 'assigned:${r.claim_id}'`), '10');
    await sql(`update day_off_notification_outbox set next_attempt_at = now()`);
    const leased = JSON.parse(await value(`set role service_role; select coalesce(jsonb_agg(to_jsonb(c)),'[]')::text from claim_day_off_notifications(10, 60, null) c`));
    assert.equal(leased.length, 1);
    assert.equal(await value(`set role service_role; select finish_day_off_notification('${leased[0].id}','${leased[0].lease_token}','sent',null,array['${U[M3]}']::uuid[])`), 'sent');
    await assert.rejects(sql(`set role authenticated; select claim_day_off_notifications(1, 60, null)`), /permission denied/);
    await clock('2099-01-11 20:30');
    assert.equal(await value(`set role service_role; select enqueue_day_off_weekly_summaries()`), '1');
    assert.equal(await value(`set role service_role; select enqueue_day_off_weekly_summaries()`), '0');
    assert.deepEqual((await outbox()).find((e) => e.event === 'weekly_summary'), {
        event: 'weekly_summary', key: `summary:${biz}:${N.mon}`, to: [owner], payload: { weekStart: N.mon } });
    await clock('2099-01-12 10:00');
    assert.equal(await value(`set role service_role; select enqueue_day_off_weekly_summaries()`), '0');
    await clock('2099-01-05 10:00');
    await reset();

    // ------------------------------------------------------------ feature off again: claims stay, picks refused
    r = await pick(M2, N.tue);
    await settings(false);
    assert.deepEqual(await pick(M3, N.wed), { ok: false, error: 'DAY_OFF_DISABLED' });
    assert.deepEqual(await one(`cancel_day_off('${U[M2]}','${biz}','${M2}','${r.claim_id}')`), { ok: false, error: 'DAY_OFF_DISABLED' });
    assert.deepEqual(await one(`set_day_off_profile('${owner}','${biz}',array['${M2}']::uuid[],true,'fixed',false,null)`), { ok: false, error: 'DAY_OFF_DISABLED' });
    assert.equal((await one(`create_staff_absence('${owner}','${biz}','${M3}','${N.tue}','${N.tue}',null)`)).ok, true, 'no group check with the feature off');
    assert.equal((await one(`day_off_team_board('${owner}','${biz}','${N.mon}')`)).enabled, false);
    await settings(true);

    // ------------------------------------------------------------ set-based planned days (20261224100000)
    // Parity with schedule_planned_day for every master and day of W and W+1, with a claim and an absence present.
    r = await pick(M4, N.wed);
    assert.equal(r.ok, true, JSON.stringify(r));
    const parity = JSON.parse(await value(`select jsonb_build_object('total', count(*),
        'differ', count(*) filter (where p.planned::text is distinct from schedule_planned_day(p.staff_id, p.day)::text),
        'absent', count(*) filter (where exists (select 1 from staff_time_off t where t.staff_id = p.staff_id and t.cancelled_at is null
                                                 and p.day between t.date_from and t.date_to)))::text
        from private.schedule_planned_days(array(select id from staff where biz_id = '${biz}'), '${W.mon}', '${N.sun}', false) p`));
    assert.equal(parity.differ, 0, JSON.stringify(parity));
    assert.equal(parity.total, 8 * 14);
    assert.ok(parity.absent >= 3, JSON.stringify(parity));
    // With absences ignored (the links) nothing differs for these week-template masters either.
    assert.equal(await value(`select count(*) from private.schedule_planned_days(array(select id from staff where biz_id = '${biz}'), '${W.mon}', '${N.sun}', true) p
        where p.planned::text is distinct from schedule_planned_day(p.staff_id, p.day)::text`), '0');
    // The claim's recompute under its locks: the links of the masters near the group give the same group and,
    // for the group's masters, the same links as the full pass.
    assert.equal(await value(`select array_to_string(private.day_off_group_of(private.day_off_links_near('${biz}','${N.mon}',array['${B1}','${B2}']::uuid[]), '${B1}'), ',')`),
        [B1, B2].join(','));
    assert.equal(await value(`select count(*) from (select * from unnest(private.day_off_links('${biz}','${N.mon}')) l where l.home_branch_id in ('${B1}','${B2}')
        except select * from unnest(private.day_off_links_near('${biz}','${N.mon}',array['${B1}','${B2}']::uuid[]))) d`), '0');
    assert.equal(await value(`select count(distinct staff_id) from unnest(private.day_off_links_near('${biz}','${N.mon}',array['${B3}']::uuid[]))`), '4',
        'only the masters of branch 3 are near it');
    // #28: a legacy-rule master of branch 3 who works Wednesdays in branch 2 links branch 3 into the group
    // even on the Wednesday of his absence.
    const ML = id(38);
    await sql(`set session_replication_role = replica;
insert into staff(id,biz_id,branch_id,user_id,is_active,full_name) values ('${ML}','${biz}','${B3}',null,true,'Легаси');
insert into staff_schedule_rules(biz_id,staff_id,branch_id,kind,day_of_week,intervals,breaks)
    values ('${biz}','${ML}','${B2}','weekly',3,'[{"start":"09:00","end":"18:00"}]','[]');
insert into staff_time_off(biz_id,staff_id,date_from,date_to,created_by) values ('${biz}','${ML}','${N.wed}','${N.wed}','${owner}');
set session_replication_role = origin;`);
    assert.equal(await value(`select schedule_planned_day('${ML}','${N.wed}') ->> 'source'`), 'unconfigured', 'schedule_planned_day itself hides it');
    assert.equal(await value(`select l.source || ' ' || l.branch_id || ' ' || l.has_hours from unnest(private.day_off_links('${biz}','${N.mon}')) l
        where l.staff_id = '${ML}' and l.day = '${N.wed}'`), `legacy ${B2} true`);
    assert.equal(await value(`select string_agg(distinct group_key, ';') from private.day_off_groups('${biz}','${N.mon}')`), [B1, B2, B3].sort().join(','));
    await sql(`delete from staff_schedule_rules where staff_id = '${ML}'; delete from staff_time_off where staff_id = '${ML}'; delete from staff where id = '${ML}';`);
    assert.equal(await value(`select count(distinct group_key) from private.day_off_groups('${biz}','${N.mon}')`), '2');
    await reset();

    // ------------------------------------------------------------ timing: 30 masters, one group of 3 branches
    const BIZ_T = id(200);
    const tBranches = [id(201), id(202), id(203)];
    const tStaff = Array.from({ length: 30 }, (_, i) => id(300 + i));
    await sql(`
insert into businesses(id, owner_id, tz) values ('${BIZ_T}', '${owner}', 'Asia/Bishkek');
insert into branches(id, biz_id, name) select b, '${BIZ_T}', 'T' from unnest(array['${tBranches.join("','")}']::uuid[]) b;
insert into branch_working_hours(biz_id,branch_id,day_of_week,intervals,breaks)
    select '${BIZ_T}', b, d, '[{"start":"08:00","end":"20:00"}]', '[]' from unnest(array['${tBranches.join("','")}']::uuid[]) b cross join generate_series(0,6) d;
insert into staff(id,biz_id,branch_id,user_id,is_active,full_name)
    select s, '${BIZ_T}', (array['${tBranches.join("','")}']::uuid[])[1 + (n % 3)::int], s, true, 'T' || n
    from unnest(array['${tStaff.join("','")}']::uuid[]) with ordinality u(s, n);
insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by)
    select st.id, '${BIZ_T}', st.branch_id, 'week', '2099-01-01', '${week({ 7: off })}', 1, '${owner}' from staff st where st.biz_id = '${BIZ_T}';
-- Two masters link the three branches (guest days in W+1).
insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by) values
    ('${tStaff[0]}','${BIZ_T}','${tBranches[0]}','day','${N.wed}','${JSON.stringify({ day: hours() })}',2,'${owner}'),
    ('${tStaff[1]}','${BIZ_T}','${tBranches[0]}','day','${N.thu}','${JSON.stringify({ day: hours() })}',2,'${owner}');
insert into day_off_settings(biz_id, enabled, default_mode) values ('${BIZ_T}', true, 'pick');
`);
    assert.equal(await value(`select count(distinct group_key) from private.day_off_groups('${BIZ_T}','${N.mon}')`), '1');
    const timing = JSON.parse(await value(`
create temp table t(kind text, ms numeric);
do $$
declare t0 timestamptz; i int; v jsonb; s uuid; ms numeric;
begin
    for i in 1..15 loop
        s := (select id from staff where biz_id = '${BIZ_T}' order by id offset (i % 30) limit 1);
        t0 := clock_timestamp(); perform private.day_off_links('${BIZ_T}', '${N.mon}');
        insert into t values ('links', extract(epoch from clock_timestamp() - t0) * 1000);
        t0 := clock_timestamp();
        begin
            v := claim_day_off(s, '${BIZ_T}', s, '${N.tue}', 'self', false);
            ms := extract(epoch from clock_timestamp() - t0) * 1000;
            raise sqlstate 'P0099';
        exception when sqlstate 'P0099' then null;
        end;
        if not (v ->> 'ok')::boolean then raise exception 'claim refused: %', v; end if;
        insert into t values ('claim', ms);
        t0 := clock_timestamp(); perform day_off_board(s, '${BIZ_T}', s);
        insert into t values ('board', extract(epoch from clock_timestamp() - t0) * 1000);
        t0 := clock_timestamp(); perform day_off_team_board('${owner}', '${BIZ_T}', '${N.mon}');
        insert into t values ('team_board', extract(epoch from clock_timestamp() - t0) * 1000);
    end loop;
end $$;
select jsonb_object_agg(kind, jsonb_build_object('median_ms', round(m::numeric, 1), 'max_ms', round(x, 1)))::text
from (select kind, percentile_cont(0.5) within group (order by ms) m, max(ms) x from t group by kind) q;`));
    console.log(`TIMING (30 masters x 7 days, one group of 3 branches, disposable PostgreSQL 17): ${JSON.stringify(timing)}`);
    assert.ok(timing.claim.median_ms < 1000, 'the claim checks stay well under the 5 s lock timeout');

    // ------------------------------------------------------------ FK cascades: branch, staff, business
    await reset();
    r = await pick(M2, N.tue);
    await pick(M4, N.wed);
    await one(`set_day_off_profile('${owner}','${biz}',array['${M3}']::uuid[],true,'fixed',false,null)`);
    await assign(M3, N.thu, true);
    await sql(`delete from branches where id = '${B2}'`); // Бека's home branch: his card, claim, places go with it.
    assert.equal(await value(`select count(*) from staff_day_off_claims where staff_id = '${M2}'`), '0');
    assert.equal(await value(`select count(*) from day_off_places`), '2');
    assert.equal(await value(`select count(*) from day_off_branch_locks where branch_id = '${B2}'`), '0');
    assert.ok(Number(await value(`select count(*) from staff_day_off_log where staff_id is null`)) >= 1, 'log rows keep the business, lose the master');
    await sql(`delete from staff where id = '${M3}'`);
    assert.equal(await value(`select count(*) from staff_day_off_profile where staff_id = '${M3}'`), '0');
    await sql(`delete from businesses where id = '${biz}'`);
    assert.equal(await value(`select (select count(*) from staff_day_off_claims c where c.biz_id = '${biz}') + (select count(*) from day_off_places p where p.biz_id = '${biz}')
        + (select count(*) from staff_day_off_log l where l.biz_id = '${biz}') + (select count(*) from day_off_notification_outbox o where o.biz_id = '${biz}')
        + (select count(*) from day_off_settings s where s.biz_id = '${biz}') + (select count(*) from staff_day_off_profile s where s.biz_id = '${biz}')
        + (select count(*) from day_off_branch_locks s where s.biz_id = '${biz}')`), '0');

    await sql(`drop table private.test_clock cascade;
create or replace function private.day_off_now() returns timestamptz language sql stable set search_path = pg_catalog as $$ select now() $$;
revoke all on function private.day_off_now() from public, anon, authenticated, service_role;`);
    await assertLiveFunctions(sql, { suite: 'test-day-off-concurrency.mjs' });
});
console.log('PASS: day-off picks: grants, window, groups, first come first served, lock order without 40P01, stale groups, quota, bookings, modes and regular days off, manager force/keep/release, R4 and deactivation, boards, outbox, cascades');
