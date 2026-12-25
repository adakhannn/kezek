// The checks of access ask private.desk_actor since 20261231320000, so a suite that runs one of them needs the desk's tables and
// its access functions. They are cut from the real migration: sections 1 and 2, without the column of booking_events, which these
// suites do not have. The whole migration runs in test-reception-desk-isolated.mjs and on the full chain (test-booking-events-db.mjs).
const fs = require('node:fs');
const path = require('node:path');

const DESK = '20261231320000_reception_desk.sql';
const PHONE = '20261231790000_reception_by_phone.sql';

function part(file, from, to) {
    const text = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '');
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    if (start < 0 || end <= start) throw new Error(`${file}: no part from ${from} to ${to}`);
    return text.slice(start, end);
}

/** What 20261231790000 changed about the tablet itself: its tables, the columns of a device and of the work screen, who may open that screen. */
function deskByPhoneSql() {
    return `set check_function_bodies = off;
${part(PHONE, 'create table public.desk_codes (', 'alter table public.walk_in_queue_entries add column desk_device_id')}
${part(PHONE, 'create function private.desk_account_works(', '-- The numbers the phone asks')}
revoke all on function private.desk_account_works(uuid) from public, anon, authenticated, service_role;
reset check_function_bodies;`;
}

function deskAccessSql() {
    // The bodies name tables that only a person at an open desk reaches (user_suspensions and others); nobody opens one here.
    return `create schema if not exists private;
set check_function_bodies = off;
${part(DESK, 'create table public.desk_businesses (', 'alter table public.booking_events add column desk_device_id')}
${part(DESK, 'create function private.desk_person(', '-- ---------------------------------------------------------------- 3.')}
${deskByPhoneSql()}`;
}

module.exports = { deskAccessSql, deskByPhoneSql };
