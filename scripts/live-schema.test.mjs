// Unit tests for the function parity comparator of the isolated SQL suites (CI-01). No Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SUPABASE_DEFAULT_PRIVILEGES, checkAgainstRatchet, compareFunctions, installOnlineRules, lastJsonLine, liveFunctionSql, loadCatalog, migrationFunctionsWhereExistSql, migrationWhereObjectsExistSql, statusCorrectionSql } = require('./lib/live-schema.cjs');

const fingerprint = (overrides = {}) => ({
    arguments: 'p_biz_id uuid, p_window_minutes integer DEFAULT 60',
    body: '0123456789abcdef0123456789abcdef',
    config: ['search_path=public, pg_temp'],
    definer: true,
    execute: { anon: false, authenticated: false, public: false, service_role: true },
    kind: 'f',
    language: 'plpgsql',
    owner: 'postgres',
    result: 'jsonb',
    strict: false,
    volatility: 'v',
    ...overrides,
});
const SIG = 'public.get_stats(uuid,integer)';
const catalog = { functions: { [SIG]: fingerprint(), 'public.other()': fingerprint({ arguments: '' }) }, dropped: ['public.purge_user'] };
const fields = (problems) => problems.map((problem) => `${problem.signature}:${problem.field}`);

test('the status correction brings its six redefinitions and its column, not the command itself', () => {
    const sql = statusCorrectionSql();
    assert.deepEqual([...sql.matchAll(/CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/g)].map((match) => match[1]), ['private.visit_package_pick',
        'public.lock_shift_for_item_write', 'public.check_explicit_schedule_booking', 'private.booking_events_record', 'public.booking_history', 'public.dashboard_bookings_page']);
    assert.match(sql, /to_regclass\('public\.client_visit_package_uses'\) is not null then alter table public\.client_visit_package_uses add column if not exists status_correction /);
    assert.doesNotMatch(sql, /create or replace function/);
});

test('the rules of online booking come with the live definition of every function that asks them, where the suite has it', () => {
    const sql = installOnlineRules((text) => text);
    const asks = Object.keys(loadCatalog().functions).filter((signature) => signature.startsWith('public.') && liveFunctionSql(signature).includes('private.online_day_over('));
    assert.deepEqual([...sql.matchAll(/to_regprocedure\('([^']+)'\) is not null then execute/g)].map((match) => match[1]).sort(), asks.sort());
    for (const rule of ['walk_in_business_tz', 'books_for_every_master', 'online_day_over', 'online_hidden_staff']) assert.match(sql, new RegExp(`FUNCTION private\\.${rule}\\(`));
});

test('identical fingerprints and functions unknown to the chain pass', () => {
    assert.deepEqual(compareFunctions(catalog, { [SIG]: fingerprint(), 'public.fixture_helper()': fingerprint() }), []);
});

test('a difference in body, config, an argument default or EXECUTE names the field', () => {
    const actual = {
        [SIG]: fingerprint({
            body: 'ffffffffffffffffffffffffffffffff',
            config: [],
            arguments: 'p_biz_id uuid, p_window_minutes integer',
            execute: { anon: true, authenticated: false, public: true, service_role: true },
        }),
    };
    assert.deepEqual(fields(compareFunctions(catalog, actual)).sort(), [`${SIG}:arguments`, `${SIG}:body`, `${SIG}:config`, `${SIG}:execute`]);
    const execute = compareFunctions(catalog, actual).find((problem) => problem.field === 'execute');
    assert.equal(execute.expected, 'anon=false, public=false');
    assert.equal(execute.actual, 'anon=true, public=true');
});

test('EXECUTE is compared only for roles the suite database has', () => {
    const actual = { [SIG]: fingerprint({ execute: { public: false, service_role: true } }) };
    assert.deepEqual(compareFunctions(catalog, actual), []);
});

test('a body-only stub may differ in body, never in interface or ACL', () => {
    const stubs = { [SIG]: { reason: 'synthetic schedule', skip: ['body'] } };
    assert.deepEqual(compareFunctions(catalog, { [SIG]: fingerprint({ body: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }) }, { stubs }), []);
    const wrongAcl = fingerprint({ body: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', execute: { anon: false, authenticated: true, public: false, service_role: true } });
    assert.deepEqual(fields(compareFunctions(catalog, { [SIG]: wrongAcl }, { stubs })), [`${SIG}:execute`]);
    assert.throws(() => compareFunctions(catalog, {}, { stubs: { [SIG]: { reason: 'x', skip: ['execute'] } } }), /cannot skip execute/);
    assert.throws(() => compareFunctions(catalog, {}, { stubs: { [SIG]: { skip: ['body'] } } }), /needs a reason/);
});

test('an obsolete stub fails: it matches live, is absent, or names no live signature', () => {
    const stubs = { [SIG]: { reason: 'old copy', skip: ['body'] } };
    assert.deepEqual(fields(compareFunctions(catalog, { [SIG]: fingerprint() }, { stubs })), [`${SIG}:stub`]);
    assert.deepEqual(fields(compareFunctions(catalog, {}, { stubs })), [`${SIG}:stub`]);
    const unknown = { 'public.gone()': { reason: 'x', skip: ['body'] } };
    assert.deepEqual(fields(compareFunctions(catalog, {}, { stubs: unknown })), ['public.gone():stub']);
});

test('an overload the chain does not have, or a dropped function, fails', () => {
    const actual = { 'public.get_stats(uuid)': fingerprint(), 'public.purge_user(uuid)': fingerprint() };
    assert.deepEqual(fields(compareFunctions(catalog, actual)), ['public.get_stats(uuid):signature', 'public.purge_user(uuid):dropped']);
});

test('the ratchet tolerates listed drift and fails on new drift and on entries that match again', () => {
    const problems = [{ signature: SIG, field: 'body' }, { signature: 'public.other()', field: 'config' }];
    assert.deepEqual(checkAgainstRatchet(problems, [SIG, 'public.other()']), { unexpected: [], obsolete: [] });
    assert.deepEqual(checkAgainstRatchet(problems, [SIG]).unexpected.map((p) => p.signature), ['public.other()']);
    assert.deepEqual(checkAgainstRatchet([], [SIG]).obsolete, [SIG]);
});

test('psql output parsing takes the JSON line', () => {
    assert.deepEqual(lastJsonLine('SET\n{"a":1}\n'), { a: 1 });
    assert.throws(() => lastJsonLine('ERROR'), /Expected JSON/);
});

test('the default-privilege emulation is the prod baseline text', () => {
    const baseline = fs.readFileSync(new URL('../supabase/migrations/20261009110000_prod_baseline.sql', import.meta.url), 'utf8');
    for (const line of SUPABASE_DEFAULT_PRIVILEGES.split('\n')) assert.ok(baseline.includes(line), line);
});

test('the catalog covers the chain and its definitions install with the catalogued ACL', () => {
    const live = loadCatalog();
    assert.ok(Object.keys(live.functions).length > 100);
    assert.equal(live.functions['private.is_valid_time_zone(text)'].execute.public, true);
    const sql = liveFunctionSql('private.is_valid_time_zone(text)');
    assert.match(sql, /^CREATE OR REPLACE FUNCTION private\.is_valid_time_zone\(/);
    assert.match(sql, /foreach r in array array\[[^\]]*'public'[^\]]*\]::text\[\]/);
});

test('a grant migration applies per object and skips objects the suite lacks', () => {
    const sql = migrationWhereObjectsExistSql('20261119060000_definer_function_hardening.sql');
    assert.equal((sql.match(/do \$guard\$/g) || []).length, 7);
    assert.ok(sql.includes('execute $statement$alter function public.branch_admins_effective(uuid) set search_path = pg_catalog, public$statement$;'));
    assert.match(sql, /exception when undefined_function or undefined_table or undefined_object then null;/);
    // Only grant, revoke and alter function statements qualify: a migration that creates or changes data does not.
    assert.throws(() => migrationWhereObjectsExistSql('20261119040000_rls_policy_hygiene.sql'), /only grant, revoke and alter function/);
});

test('a migration of function redefinitions applies only to the functions the suite has', () => {
    const sql = migrationFunctionsWhereExistSql('20261125100000_business_time_zone_days.sql');
    assert.equal((sql.match(/do \$apply\$/g) || []).length, 8);
    assert.ok(sql.includes("where n.nspname = 'public' and p.proname = 'calculate_staff_day_metrics') then"));
    assert.ok(sql.includes('execute $statement$CREATE OR REPLACE FUNCTION public.can_use_promotion('));
    // A migration that drops or creates anything else does not qualify.
    assert.throws(() => migrationFunctionsWhereExistSql('20261125100100_booking_receipt_time_zone.sql'), /only create or replace function blocks/);
});

// PostgREST (the v13 line on Supabase) re-runs a transaction that fails with 40001 again and again, so a
// function that raised 40001 as a business refusal hung the request and held a connection (mark-attendance,
// 10 Dec 2026). Business refusals raise PT409 (20261226090600, apps/web/src/lib/sqlConflict.ts).
test('no function of the chain raises 40001 or 40P01 itself', () => {
    const text = fs.readFileSync(new URL('../supabase/generated/function-definitions.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const raises = /errcode\s*=\s*'(40001|40P01|serialization_failure|deadlock_detected)'|raise\s+(?:exception\s+)?(serialization_failure|deadlock_detected)\b/i;
    const offenders = text.split(/^-- signature: /m).slice(1)
        .filter((block) => raises.test(block))
        .map((block) => block.slice(0, block.indexOf('\n')));
    assert.deepEqual(offenders, []);
    assert.ok(text.includes("errcode='PT409',message='BOOKING_FINANCIAL_REVIEW_REQUIRED'"));
});
