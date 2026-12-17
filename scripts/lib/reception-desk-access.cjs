// The checks of access ask private.desk_actor since 20261231320000, so a suite that runs one of them needs the desk's tables and
// its access functions. They are cut from the real migration: sections 1 and 2, without the column of booking_events, which these
// suites do not have. The whole migration runs in test-reception-desk-isolated.mjs and on the full chain (test-booking-events-db.mjs).
const fs = require('node:fs');
const path = require('node:path');

const FILE = '20261231320000_reception_desk.sql';

function part(text, from, to) {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    if (start < 0 || end <= start) throw new Error(`${FILE}: no part from ${from} to ${to}`);
    return text.slice(start, end);
}

function deskAccessSql() {
    const text = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'migrations', FILE), 'utf8').replace(/\r/g, '');
    // The bodies name tables that only a person at an open desk reaches (user_suspensions and others); nobody opens one here.
    return `create schema if not exists private;
set check_function_bodies = off;
${part(text, 'create table public.desk_businesses (', 'alter table public.booking_events add column desk_device_id')}
${part(text, 'create function private.desk_person(', '-- ---------------------------------------------------------------- 3.')}
reset check_function_bodies;`;
}

module.exports = { deskAccessSql };
