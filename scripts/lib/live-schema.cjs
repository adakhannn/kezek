// Function parity for the isolated SQL suites (CI-01). The catalog in supabase/generated is built
// from a database that applied the whole migration chain (pnpm generate:function-catalog); every
// suite compares the functions it ends up with against it, so a suite that runs a superseded or
// hand-written copy of a live function fails instead of testing behaviour production no longer has.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const CATALOG_PATH = path.join(ROOT, 'supabase', 'generated', 'function-catalog.json');
const DEFINITIONS_PATH = path.join(ROOT, 'supabase', 'generated', 'function-definitions.sql');
const RATCHET_PATH = path.join(ROOT, 'scripts', 'sql-parity-ratchet.json');

const CLIENT_ROLES = ['anon', 'authenticated', 'service_role'];

// Project functions: schemas public and private, without extension members (PostGIS and others).
const PROJECT_FUNCTIONS = `from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where n.nspname in ('public', 'private')
      and not exists (select 1 from pg_depend d
          where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`;

// One JSON object keyed by signature. EXECUTE is reported for PUBLIC and for each client role that
// exists in the database (a suite without a role cannot be compared on it).
const FINGERPRINT_SQL = `set search_path = pg_catalog;
select coalesce(json_object_agg(f.signature, f.fingerprint), '{}'::json)::text from (
    select p.oid::regprocedure::text as signature, json_build_object(
        'body', md5(replace(coalesce(nullif(p.prosrc, ''), pg_get_function_sqlbody(p.oid)), chr(13), '')),
        'arguments', pg_get_function_arguments(p.oid),
        'result', pg_get_function_result(p.oid),
        'language', l.lanname::text,
        'kind', p.prokind::text,
        'definer', p.prosecdef,
        'volatility', p.provolatile::text,
        'strict', p.proisstrict,
        'owner', pg_get_userbyid(p.proowner)::text,
        'config', coalesce(to_json(array(select c from unnest(p.proconfig) c order by c)), '[]'::json),
        'execute', (jsonb_build_object('public', exists (select 1
                from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
            || coalesce((select jsonb_object_agg(r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE'))
                from pg_roles r where r.rolname in (${CLIENT_ROLES.map((role) => `'${role}'`).join(', ')})), '{}'::jsonb))::json
    ) as fingerprint
    ${PROJECT_FUNCTIONS}
) f;`;

const DEFINITIONS_SQL = `set search_path = pg_catalog;
select coalesce(json_agg(json_build_object('signature', p.oid::regprocedure::text,
    'definition', replace(pg_get_functiondef(p.oid), chr(13), '')) order by p.oid::regprocedure::text), '[]'::json)::text
    ${PROJECT_FUNCTIONS}
      and p.prokind <> 'a';`;

// The function defaults of the prod baseline (20261009110000_prod_baseline.sql): migrations that ran
// before 20261119030000_closed_default_privileges created their functions under them, so a suite that
// applies such a migration must create its functions under the same defaults to get the same ACL.
const SUPABASE_DEFAULT_PRIVILEGES = [
    'ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";',
    'ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";',
    'ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";',
    'ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";',
].join('\n');

const FIELDS = ['arguments', 'result', 'kind', 'definer', 'owner', 'execute', 'strict', 'language', 'volatility', 'config', 'body'];
// A declared stub may differ from live only in what it computes, never in how it is called or who may call it.
const STUB_SKIPPABLE = new Set(['body', 'language', 'volatility', 'config']);

const functionName = (signature) => signature.slice(0, signature.indexOf('('));

function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
    }
    return value;
}

function lastJsonLine(output) {
    const lines = String(output ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const line = [...lines].reverse().find((candidate) => candidate.startsWith('{') || candidate.startsWith('['));
    if (!line) throw new Error(`Expected JSON from the database, got: ${String(output).slice(0, 200)}`);
    return JSON.parse(line);
}

function loadJson(file, hint) {
    if (!fs.existsSync(file)) throw new Error(`${path.relative(ROOT, file)} is missing. ${hint}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const loadCatalog = () => loadJson(CATALOG_PATH, 'Run pnpm generate:function-catalog with the local stack running.');
const loadRatchet = () => (fs.existsSync(RATCHET_PATH) ? JSON.parse(fs.readFileSync(RATCHET_PATH, 'utf8')) : {});

function executeDifferences(live, actual) {
    return Object.keys(actual).filter((role) => role in live && live[role] !== actual[role]);
}

/**
 * Compares the functions of a suite database with the catalog. Returns one problem per signature
 * and field; an empty array means every catalogued function the suite has is the live one.
 */
function compareFunctions(catalog, actual, { stubs = {} } = {}) {
    const problems = [];
    const live = catalog.functions;
    const liveNames = new Map();
    for (const signature of Object.keys(live)) {
        const name = functionName(signature);
        liveNames.set(name, [...(liveNames.get(name) ?? []), signature]);
    }
    const dropped = new Set(catalog.dropped ?? []);

    for (const [signature, stub] of Object.entries(stubs)) {
        for (const field of stub.skip ?? []) {
            if (!STUB_SKIPPABLE.has(field)) throw new Error(`Stub ${signature} cannot skip ${field}: only ${[...STUB_SKIPPABLE].join(', ')}`);
        }
        if (!stub.reason) throw new Error(`Stub ${signature} needs a reason`);
        if (!live[signature]) problems.push({ signature, field: 'stub', expected: 'a live signature', actual: 'not in the catalog: remove the stub' });
        else if (!actual[signature]) problems.push({ signature, field: 'stub', expected: 'created by the suite', actual: 'absent: remove the stub' });
    }

    for (const signature of Object.keys(actual).sort()) {
        const fingerprint = actual[signature];
        const reference = live[signature];
        if (!reference) {
            const name = functionName(signature);
            if (liveNames.has(name)) {
                problems.push({ signature, field: 'signature', expected: liveNames.get(name).join(' | '), actual: signature });
            } else if (dropped.has(name)) {
                problems.push({ signature, field: 'dropped', expected: 'absent (a migration drops it)', actual: signature });
            }
            continue;
        }
        const stub = stubs[signature];
        const skip = new Set(stub?.skip ?? []);
        let differs = false;
        for (const field of FIELDS) {
            if (field === 'execute') {
                const roles = executeDifferences(reference.execute, fingerprint.execute);
                if (roles.length === 0) continue;
                differs = true;
                problems.push({
                    signature,
                    field: 'execute',
                    expected: roles.map((role) => `${role}=${reference.execute[role]}`).join(', '),
                    actual: roles.map((role) => `${role}=${fingerprint.execute[role]}`).join(', '),
                });
                continue;
            }
            if (JSON.stringify(reference[field]) === JSON.stringify(fingerprint[field])) continue;
            differs = true;
            if (!skip.has(field)) problems.push({ signature, field, expected: reference[field], actual: fingerprint[field] });
        }
        if (stub && !differs) problems.push({ signature, field: 'stub', expected: 'differs from live', actual: 'matches live: remove the stub' });
    }
    return problems;
}

function describe(problem) {
    const show = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
    return `${problem.signature}: ${problem.field} (live ${show(problem.expected)}; suite ${show(problem.actual)})`;
}

/**
 * Checks problems against the ratchet entry of a suite: signatures listed there are known drift
 * that may still mismatch; a listed signature that matches again is obsolete and fails, so the
 * ratchet only shrinks.
 */
function checkAgainstRatchet(problems, allowed) {
    const allowedSet = new Set(allowed);
    const failing = new Set(problems.map((problem) => problem.signature));
    return {
        unexpected: problems.filter((problem) => !allowedSet.has(problem.signature)),
        obsolete: allowed.filter((signature) => !failing.has(signature)),
    };
}

function finish(output, { suite, stubs }) {
    const problems = compareFunctions(loadCatalog(), lastJsonLine(output), { stubs });
    if (process.env.SQL_PARITY_COLLECT) {
        const signatures = [...new Set(problems.map((problem) => problem.signature))].sort();
        console.log(`SQL_PARITY ${JSON.stringify({ suite, signatures, problems: problems.map(describe) })}`);
        return;
    }
    const { unexpected, obsolete } = checkAgainstRatchet(problems, loadRatchet()[suite] ?? []);
    if (unexpected.length === 0 && obsolete.length === 0) return;
    const lines = [
        `${suite}: functions differ from the migration chain (supabase/generated/function-catalog.json).`,
        ...unexpected.map((problem) => `- ${describe(problem)}`),
        ...obsolete.map((signature) => `- ${signature}: listed in scripts/sql-parity-ratchet.json but matches now; remove the entry`),
        'Apply the real migration, install the live definition (installLiveFunction) or declare a stub with a reason.',
    ];
    throw new Error(lines.join('\n'));
}

/**
 * Compares the functions of the suite database with the catalog. `query` runs SQL as postgres and
 * returns its psql -At output, as a string or a promise of one.
 */
function assertLiveFunctions(query, { suite, stubs = {} }) {
    if (!suite) throw new Error('assertLiveFunctions needs the suite file name');
    const output = query(FINGERPRINT_SQL);
    if (output && typeof output.then === 'function') return output.then((text) => finish(text, { suite, stubs }));
    finish(output, { suite, stubs });
    return undefined;
}

function loadDefinitions() {
    if (!fs.existsSync(DEFINITIONS_PATH)) throw new Error('supabase/generated/function-definitions.sql is missing. Run pnpm generate:function-catalog.');
    const definitions = new Map();
    const blocks = fs.readFileSync(DEFINITIONS_PATH, 'utf8').replace(/\r\n/g, '\n').split(/^-- signature: /m).slice(1);
    for (const block of blocks) {
        const newline = block.indexOf('\n');
        definitions.set(block.slice(0, newline), block.slice(newline + 1).trimEnd());
    }
    return definitions;
}

// Whoever computes free time also asks whether the person behind the card is booked in their other business (20270102120000).
const BUSY_ELSEWHERE = 'private.staff_busy_elsewhere(uuid,timestamp with time zone,timestamp with time zone)';

/**
 * SQL that installs the live definition and ACL of one function, for a dependency of the behaviour
 * a suite tests. The migration under test must still be applied from its real file.
 */
function liveFunctionSql(signature) {
    const definition = loadDefinitions().get(signature);
    const fingerprint = loadCatalog().functions[signature];
    if (!definition || !fingerprint) throw new Error(`${signature} is not in the function catalog`);
    const grants = Object.entries(fingerprint.execute)
        .filter(([, allowed]) => allowed)
        .map(([role]) => role);
    const literal = signature.replace(/'/g, "''");
    const needs = signature !== BUSY_ELSEWHERE && definition.includes('private.staff_busy_elsewhere(')
        ? `create schema if not exists private;\n${liveFunctionSql(BUSY_ELSEWHERE)}\n` : '';
    return `${needs}${definition}
do $acl$ declare r text; begin
    execute format('revoke all on function %s from public', '${literal}');
    foreach r in array array[${CLIENT_ROLES.map((role) => `'${role}'`).join(', ')}] loop
        if to_regrole(r) is not null then execute format('revoke all on function %s from %I', '${literal}', r); end if;
    end loop;
    foreach r in array array[${grants.map((role) => `'${role}'`).join(', ') || "''"}]::text[] loop
        if r = 'public' then execute format('grant execute on function %s to public', '${literal}');
        elsif r <> '' and to_regrole(r) is not null then execute format('grant execute on function %s to %I', '${literal}', r);
        end if;
    end loop;
end $acl$;`;
}

function installLiveFunction(query, signature) {
    return query(liveFunctionSql(signature));
}

/**
 * public.cancel_booking as it is now, with the helper it asks about a place in the live queue (20261231690000). The bookings of the
 * suite need the column source; the helper returns before it reads the queue unless a booking came from there.
 */
function installCancelBooking(query) {
    return query(['create schema if not exists private;', liveFunctionSql('private.walk_in_left_by_client(public.bookings,uuid)'),
        liveFunctionSql('public.cancel_booking(uuid)')].join('\n'));
}

/**
 * public.create_confirmed_booking as it is now, with the step that books one master (20261231730000), the client's wish
 * (20261231760000) and the limits of an account (20261231920000: whatever the suite books counts as made online). For «Любой мастер» it also
 * asks the schedule and the live queue: scripts/test-queue-and-slots-db.mjs covers that on the full chain.
 */
function installClientBooking(query) {
    return query(['create schema if not exists private;',
        'alter table public.bookings add column if not exists client_note text;',
        "alter table public.bookings add column if not exists created_via text default 'online';",
        liveFunctionSql('private.booking_client_note(jsonb)'),
        liveFunctionSql('public.assert_client_booking_limits(uuid,uuid)'),
        liveFunctionSql('private.client_booking_take(uuid,uuid,uuid,timestamp with time zone,uuid,jsonb,uuid,text,text,text,boolean)'),
        liveFunctionSql('private.booking_master_refused(text,text)'),
        liveFunctionSql('public.create_confirmed_booking(uuid,jsonb,text,uuid)')].join('\n'));
}

const CLIENT_NOTE_MIGRATION = '20261231760000_booking_client_note.sql';

/** The client's wish on a booking (20261231760000): the column, and the trigger that takes it away with the client's other data. */
function installClientNote(query) {
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', CLIENT_NOTE_MIGRATION), 'utf8').replace(/\r/g, '');
    const trigger = /^create trigger booking_client_note_forget\n[^;]+;$/m.exec(text);
    if (!trigger) throw new Error(`${CLIENT_NOTE_MIGRATION}: the trigger was not found`);
    return query(['create schema if not exists private;', 'alter table public.bookings add column if not exists client_note text;',
        liveFunctionSql('private.booking_client_note_forget()'), trigger[0]].join('\n'));
}

// Whoever offers, takes or moves a booking of a client asks the two rules below.
const ASKS_ONLINE_RULES = [
    'public.get_free_slots_service_day_v2(uuid,uuid,date,integer,integer,uuid)',
    'public.get_free_slots_complex_day_v1(uuid,uuid,uuid,date,integer,integer,integer)',
    'public.client_booking_move_starts(uuid,date)',
    'public.reschedule_booking_request(uuid,uuid,timestamp with time zone,uuid)',
    'public.move_booking_by_chat_guest(uuid,uuid,timestamp with time zone,text)',
];

/**
 * What clients may book today: not a master over the plan's limit and not one who has closed the shift of that day (20261231740000), with
 * the live definition of each function the suite has that asks for it. A suite without shifts gets an empty table: no day is over in it.
 * After the last migration of the suite that redefines one of these functions.
 */
function installOnlineRules(query) {
    return query(['create schema if not exists private;',
        'create table if not exists public.staff_shifts(staff_id uuid, shift_date date, status text);',
        ...['private.walk_in_business_tz(uuid)', 'private.books_for_every_master(uuid,uuid)', 'private.online_day_over(uuid,uuid,date,uuid)',
            'private.online_hidden_staff(uuid,uuid)'].map(liveFunctionSql),
        ...ASKS_ONLINE_RULES.map((signature) => `do $has$ begin
    if to_regprocedure('${signature}') is not null then execute $live$${liveFunctionSql(signature)}$live$; end if;
end $has$;`)].join('\n'));
}

// Whoever makes a list of places leaves out one that opens only by its link (businesses.in_catalog, 20261231840000).
const ASKS_IN_CATALOG = ['public.public_bookable_business_ids()', 'public.whatsapp_assistant_choose_salons(text,uuid,uuid,text,text)'];

/** The column of 20261231840000 and the live definition of each function of the suite that asks it; its own check runs the whole file. */
function installInCatalog(query) {
    return query(['alter table public.businesses add column if not exists in_catalog boolean not null default true;',
        ...ASKS_IN_CATALOG.map((signature) => `do $has$ begin
    if to_regprocedure('${signature}') is not null then execute $live$${liveFunctionSql(signature)}$live$; end if;
end $has$;`)].join('\n'));
}

/**
 * SQL that runs each statement of a grant-and-config migration (statements like `revoke ... on
 * function f(...) from ...;` or `alter function f(...) set ...;`) and skips the ones whose function,
 * table or role the suite database does not have. A suite that builds only part of the schema can
 * then apply the real migration file to the part it has, instead of copying its grants by hand.
 */
function migrationWhereObjectsExistSql(file) {
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8')
        .replace(/\r/g, '')
        .replace(/--[^\n]*/g, '');
    const statements = text.split(';').map((statement) => statement.trim()).filter(Boolean);
    for (const statement of statements) {
        if (!/^(revoke|grant|alter\s+function)\b/i.test(statement) || statement.includes('$')) {
            throw new Error(`${file}: only grant, revoke and alter function statements can be applied per object: ${statement.slice(0, 60)}`);
        }
    }
    return statements.map((statement) => `do $guard$ begin
    execute $statement$${statement}$statement$;
exception when undefined_function or undefined_table or undefined_object then null;
end $guard$;`).join('\n');
}

function applyMigrationWhereObjectsExist(query, file) {
    return query(migrationWhereObjectsExistSql(file));
}

// The old schedule model (staff_schedule_rules, working_hours) left with 20261231620000, so no suite builds its tables. An older
// migration whose functions still name them runs without validating function bodies, which the full chain does; after the last of
// such migrations a suite calls applyOldScheduleRemoval, which brings the definitions of today.
const OLD_SCHEDULE_MODEL = /\b(?:staff_schedule_rules|working_hours)\b/;
const withoutOldScheduleTables = (text) => (OLD_SCHEDULE_MODEL.test(text.replace(/--[^\n]*/g, '')) ? `set check_function_bodies = off;\n${text}` : text);

const functionBlocks = (text) => [...text.matchAll(/CREATE OR REPLACE FUNCTION ([a-z_]+)\.([a-z0-9_]+)\([\s\S]*?\n\$function\$\n;/g)];

function whereFunctionExists(file, schema, name, statements) {
    if (statements.some((statement) => statement.includes('$apply$') || statement.includes('$statement$'))) throw new Error(`${file}: ${schema}.${name} contains $apply$ or $statement$`);
    return `do $apply$ begin
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = '${schema}' and p.proname = '${name}') then
${statements.map((statement) => `        execute $statement$${statement.replace(/;$/, '')}$statement$;`).join('\n')}
    end if;
end $apply$;`;
}

/**
 * SQL that runs each `create or replace function` of a migration made only of such redefinitions
 * (plus begin, set local and commit), and only for the functions the suite database already has
 * (matched by schema and name). A suite that holds some of those functions from an earlier
 * migration then gets the real later definitions, and keeps owner and grants (create or replace
 * leaves them as they were); functions the suite does not build are not created.
 */
function migrationFunctionsWhereExistSql(file) {
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '');
    const blocks = functionBlocks(text);
    const rest = blocks.reduce((remaining, block) => remaining.replace(block[0], ''), text)
        .replace(/--[^\n]*/g, '')
        .split(';').map((statement) => statement.trim()).filter(Boolean);
    const unexpected = rest.filter((statement) => !/^(begin|commit|set local [a-z_]+ = '[^']*')$/i.test(statement));
    if (!blocks.length || unexpected.length) {
        throw new Error(`${file}: only create or replace function blocks can be applied per function: ${(unexpected[0] ?? 'no function').slice(0, 60)}`);
    }
    return withoutOldScheduleTables(blocks.map(([definition, schema, name]) => whereFunctionExists(file, schema, name, [definition])).join('\n'));
}

function applyMigrationFunctionsWhereExist(query, file) {
    return query(migrationFunctionsWhereExistSql(file));
}

// What reads the price of a booking (20270102100000): the price of its day, and of the price list where the booking has none.
const READS_BOOKING_PRICE = ['private.booking_catalog_amount(uuid)', 'private.visit_package_quote(uuid,uuid,numeric)'];

/** The columns of 20270102100000 and the live definition of each function of the suite that reads them; scripts/booking-events-checks.sql checks the rest. */
function applyBookingPrices(query) {
    return query([...['bookings', 'booking_services'].map((table) => `alter table if exists public.${table} add column if not exists price_from numeric, add column if not exists price_to numeric;`),
        ...READS_BOOKING_PRICE.map((signature) => `do $has$ begin
    if to_regprocedure('${signature}') is not null then execute $live$${liveFunctionSql(signature)}$live$; end if;
end $has$;`)].join('\n'));
}

/**
 * The functions 20261231930000 (gift certificates) redefines, each only where the suite has it. The file also makes tables, a trigger and
 * grants: scripts/test-gift-certificates-db.mjs applies it whole; here the rest is left out on purpose.
 */
function applyGiftCertificateFunctions(query) {
    const file = '20261231930000_gift_certificates.sql';
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '');
    const blocks = functionBlocks(text);
    if (!blocks.length) throw new Error(`${file}: no functions found`);
    return query(`set check_function_bodies = off;\n${blocks.map(([definition, schema, name]) => whereFunctionExists(file, schema, name, [definition])).join('\n')}`);
}

/**
 * SQL of the redefinitions of 20261231620000 (the old schedule model goes away), each only where the suite has the function. The file
 * replaces private.schedule_planned_days(…, boolean) by one without the last argument, so that one is dropped first and the new one gets
 * the file's own revoke. What the file drops (two tables, two functions, a guard, a type) no suite builds.
 */
function oldScheduleRemovalSql() {
    const file = '20261231620000_drop_old_schedule_model.sql';
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '');
    const statement = (pattern) => {
        const found = pattern.exec(text);
        if (!found) throw new Error(`${file}: no statement ${pattern}`);
        return found[0];
    };
    const drop = statement(/^drop function private\.schedule_planned_days\(uuid\[\], date, date, boolean\);$/m).replace('drop function', 'drop function if exists');
    const revoke = statement(/^revoke all on function private\.schedule_planned_days\(uuid\[\], date, date\) from [a-z_, ]+;$/m);
    return functionBlocks(text).map(([definition, schema, name]) => whereFunctionExists(file, schema, name,
        name === 'schedule_planned_days' ? [drop, definition, revoke] : [definition])).join('\n');
}

function applyOldScheduleRemoval(query) {
    return query(oldScheduleRemovalSql());
}

/**
 * SQL of 20261231660000 (the owner corrects a finished visit) for a suite with a part of the schema: its column where the table of the
 * package visits is, and its redefinitions of older functions, each only where the suite has the function. The correction itself runs in the
 * full chain (scripts/sql/probe-correct-booking-status.sql).
 */
function statusCorrectionSql() {
    const file = '20261231660000_correct_booking_status.sql';
    // The file ends a body with «$function$;», functionBlocks looks for the two on their own lines.
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '').replace(/^\$function\$;$/gm, '$$function$$\n;');
    const column = /^alter table public\.client_visit_package_uses add column [^;]+;$/m.exec(text);
    if (!column || !functionBlocks(text).length) throw new Error(`${file}: no column of the package visits or no redefinitions`);
    return `set check_function_bodies = off;
do $column$ begin
    if to_regclass('public.client_visit_package_uses') is not null then ${column[0]} end if;
end $column$;
${functionBlocks(text).map(([definition, schema, name]) => whereFunctionExists(file, schema, name, [definition])).join('\n')}`;
}

function applyStatusCorrection(query) {
    return query(statusCorrectionSql());
}

/**
 * 20261231420000 (B-023): the person a prepared team message is for, after the outbox functions it replaces. The access check
 * reads tables a synthetic schema may lack, so its body is not validated here; booking-cancel-requests-checks.sql runs it.
 * Then 20261231520000 (audit A11 step 2) for the functions the suite has: team_recipient_allowed without the retired key admin.
 */
function applyTeamDeliveryRecipients(query) {
    const file = path.join(ROOT, 'supabase', 'migrations', '20261231420000_team_delivery_recipient_access.sql');
    return query(`create schema if not exists private; set check_function_bodies = off;\n${fs.readFileSync(file, 'utf8')}\n`
        + migrationFunctionsWhereExistSql('20261231520000_retire_admin_manager_functions.sql'));
}

/**
 * One numbered part of 20261231440000 («-- ----- 2. …» up to the next header): the suites of the booking chat build only the
 * tables of their own part.
 */
function bookingChatCompletionSql(part) {
    const text = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261231440000_booking_chat_completion.sql'), 'utf8').replace(/\r/g, '');
    const section = text.split(/\n-- -{20,} (?=\d\. )/).find((item) => item.startsWith(`${part}. `));
    if (!section) throw new Error(`20261231440000 has no part ${part}`);
    return `-- ${section.replace(/\ncommit;\s*$/, '\n')}`;
}

module.exports = {
    CATALOG_PATH,
    DEFINITIONS_PATH,
    RATCHET_PATH,
    FINGERPRINT_SQL,
    DEFINITIONS_SQL,
    SUPABASE_DEFAULT_PRIVILEGES,
    STUB_SKIPPABLE,
    applyBookingPrices,
    applyGiftCertificateFunctions,
    applyMigrationFunctionsWhereExist,
    applyMigrationWhereObjectsExist,
    applyOldScheduleRemoval,
    applyStatusCorrection,
    applyTeamDeliveryRecipients,
    assertLiveFunctions,
    bookingChatCompletionSql,
    checkAgainstRatchet,
    compareFunctions,
    functionName,
    installCancelBooking,
    installClientBooking,
    installClientNote,
    installInCatalog,
    installLiveFunction,
    installOnlineRules,
    lastJsonLine,
    liveFunctionSql,
    loadCatalog,
    loadRatchet,
    migrationFunctionsWhereExistSql,
    migrationWhereObjectsExistSql,
    oldScheduleRemovalSql,
    sortKeys,
    statusCorrectionSql,
    withoutOldScheduleTables,
};
