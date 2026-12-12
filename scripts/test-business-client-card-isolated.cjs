// Integration fixture for 20261228090000_business_client_card (client card, step 1) and 20261228100000_business_client_notes
// (step 2: notes, «Важно», the master's access, the journal, account deletion and the 7-year job). A disposable PostgreSQL
// with the tables the two reads use and the production helpers (normalize_booking_phone, the business-manager
// predicates, the business time zone, the team-member rule) checks: who may read (owner, admin, manager and the
// platform admin; never a master, another business, a client or anon), one card per guest phone across formats,
// guest bookings joining an account only through its CONFIRMED phone, the «Потрачено» rule (lines after the
// discount without their prepaid part, tips out, package sales net of refunds), a package buyer who never booked,
// the business's own team hidden (no row, no card),
// search, sort, pages and the card's upcoming / history / packages. Step 2: a master sees only clients with a booking to
// them (not hold), no money but their own visits; notes (own vs others', managers any, stale updated_at, body limits,
// bookings of the client only); the tables closed to clients; one journal row per operation, append-only; pinned notes
// per booking scoped to the master's own bookings and the business; account deletion and lapsed guest cards erase
// notes and journal texts; another business sees nothing. Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-client-card-${randomUUID()}`;
const docker = (args, input = '') => new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (data) => { out += data; });
    child.stderr.on('data', (data) => { err += data; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out || `exit ${code}`))));
    child.stdin.end(input);
});
const sql = (input) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], input);
const as = (role, sub) => `set role ${role}; set request.jwt.claims='${JSON.stringify({ sub: sub ?? '', role })}';`;

const id = () => randomUUID();
const [bizA, bizB, branchA, branchB] = [id(), id(), id(), id()];
const [owner, admin, manager, master, managerB, superAdmin, stranger] = [id(), id(), id(), id(), id(), id(), id()];
// Clients: an account with a confirmed phone, one with an unconfirmed phone, one with only a profile phone.
const [confirmed, unconfirmed, profileOnly, teamClient] = [id(), id(), id(), id()];
// A package buyer who never booked here (S1) and an account known here only by guest bookings with its confirmed phone (N1).
const [packageOnly, guestOnly] = [id(), id()];
const [staffA, staffA2, staffMaster, staffB] = [id(), id(), id(), id()];
const [haircut, color, serviceB] = [id(), id(), id()];
const [planA, planB] = [id(), id()];
let created = false;

// ------------------------------------------------------------------------------------------------ step 2
// Runs after the step 1 checks and the 20k-booking load (nothing below changes what those checked).
async function stepTwo({ sql, as, card, R, bookings: { c1, cGuest, g1 } }) {
    const lit = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
    const [masterX, masterY, masterZ, masterB] = [id(), id(), id(), id()];
    const [staffX, staffY, staffZ, staffBX] = [id(), id(), id(), id()];
    const [mX1, mXHold, mY1, mZ1, oldGuest, guestOnlyOwn, bBooking] = [id(), id(), id(), id(), id(), id(), id()];
    const at = (day) => `date_trunc('day', now()) + interval '${day} days' + interval '10 hours'`;
    const row = (bid, biz, branch, service, staff, client, name, phone, status, day) =>
        `('${bid}', '${biz}', '${branch}', '${service}', '${staff}', ${lit(client)}, ${lit(name)}, ${lit(phone)}, '${status}', ${at(day)}, ${at(day)} + interval '1 hour')`;
    await sql(`insert into public.staff values ('${staffX}', '${bizA}', 'Мастер Икс', '${masterX}', null, true),
            ('${staffY}', '${bizA}', 'Мастер Игрек', '${masterY}', null, true),
            ('${staffZ}', '${bizA}', 'Уволенный', '${masterZ}', null, false),
            ('${staffBX}', '${bizB}', 'Мастер B2', '${masterB}', null, true);
        insert into public.user_roles values ('${masterX}', '${R.staff}', '${bizA}'), ('${masterY}', '${R.staff}', '${bizA}'),
            ('${masterZ}', '${R.staff}', '${bizA}'), ('${masterB}', '${R.staff}', '${bizB}');
        insert into public.profiles values ('${manager}', 'Менеджер Мира', null);
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at) values
            ${row(mX1, bizA, branchA, haircut, staffX, confirmed, null, null, 'paid', -6)},
            ${row(mXHold, bizA, branchA, haircut, staffX, null, 'Айгерим', '+996555123456', 'hold', 2)},
            ${row(mY1, bizA, branchA, haircut, staffY, confirmed, null, null, 'confirmed', 4)},
            ${row(mZ1, bizA, branchA, haircut, staffZ, confirmed, null, null, 'paid', -7)},
            ${row(oldGuest, bizA, branchA, haircut, staffX, null, 'Старый гость', '+996700444555', 'paid', -9)},
            ${row(bBooking, bizB, branchB, serviceB, staffBX, confirmed, null, null, 'paid', -2)};
        insert into public.staff_shift_items(booking_id, service_amount, payment_method) values ('${mX1}', 1500, 'cash');`);

    const rpc = async (who, call) => JSON.parse(await sql(`${as('authenticated', who)} select ${call}::text`));
    const cardAs = (who, key, biz = bizA) => rpc(who, `public.business_client_card('${biz}', '${key}')`);
    const create = (who, key, body, extra = '', biz = bizA) =>
        rpc(who, `public.business_client_note_create('${biz}', '${key}', ${lit(body)}${extra ? `, ${extra}` : ''})`).then((r) => r.note);
    const update = (who, note, body, pinned, expected = note.updatedAt) =>
        rpc(who, `public.business_client_note_update('${bizA}', '${note.id}', ${lit(body)}, ${pinned}, ${lit(expected)})`).then((r) => r.note);
    const remove = (who, note) => rpc(who, `public.business_client_note_delete('${bizA}', '${note.id}')`);
    const pinned = (who, ids, biz = bizA) => rpc(who, `public.business_client_pinned('${biz}', array[${ids.map((x) => `'${x}'`).join(', ')}]::uuid[])`);
    const audit = (who, key, args = '') => rpc(who, `public.business_client_audit_page('${bizA}', '${key}'${args ? `, ${args}` : ''})`);
    const count = async (query) => Number(await sql(query));
    const ACCOUNT = `a:${confirmed}`;

    // ---------------------------------------------------------------- the master's access
    const asMaster = await cardAs(masterX, ACCOUNT);
    assert.deepEqual(asMaster.viewer, { role: 'staff', canSeeMoney: false, canManageAllNotes: false });
    assert.equal(asMaster.summary.spent, null, 'a master sees no total');
    assert.equal(asMaster.history.find((v) => v.bookingId === mX1).amount, 1500, 'the master\'s own visit keeps its amount');
    assert.equal(asMaster.history.find((v) => v.bookingId === c1).amount, null, 'another master\'s visit hides it');
    assert.equal(asMaster.historyTotal, 8, 'the whole history of the business');
    assert.ok(asMaster.upcoming.some((v) => v.bookingId === mY1), 'upcoming bookings with other masters too');
    assert.equal((await cardAs(masterX, 'p:+996700111222')).client.key, ACCOUNT, 'the auto-linked guest key opens the account for a master');
    const asManager = await card(ACCOUNT);
    assert.deepEqual(asManager.viewer, { role: 'manager', canSeeMoney: true, canManageAllNotes: true });
    assert.equal(asManager.summary.spent, 10700, 'step 1 total plus the master\'s 1500 visit');
    assert.equal(asManager.history.find((v) => v.bookingId === c1).amount, 1000);
    for (const [who, key, why] of [
        [masterX, 'p:+996555123456', 'only a hold booking with this master'],
        [masterX, `a:${randomUUID()}`, 'not a client at all: FORBIDDEN, never NOT_FOUND'],
        [masterX, 'p:+996700333444', 'a client of other masters only'],
        [masterX, `a:${teamClient}`, 'a team member'],
        [masterZ, ACCOUNT, 'an inactive staff card'],
        [masterB, ACCOUNT, 'a master of another business'],
        [managerB, ACCOUNT, 'a manager of another business'],
        [stranger, ACCOUNT, 'a client role'],
    ]) {
        await assert.rejects(cardAs(who, key), /CLIENT_CARD_FORBIDDEN/, why);
    }
    await assert.rejects(cardAs(masterX, 'x'), /CLIENT_CARD_BAD_KEY/);
    await assert.rejects(rpc(masterX, `public.business_clients_page('${bizA}')`), /CLIENT_CARD_FORBIDDEN/, 'no list for masters');
    console.log('PASS master access: only own clients (not hold), whole history, own amounts only, no total, no list');

    // ---------------------------------------------------------------- notes: who writes, edits, deletes
    const mgrNote = await create(manager, ACCOUNT, '  Формула 6/0, любит короткие  ', `p_pinned => true, p_booking_id => '${c1}'`);
    assert.deepEqual([mgrNote.body, mgrNote.pinned, mgrNote.bookingId, mgrNote.edited, mgrNote.author, mgrNote.canEdit, mgrNote.canDelete],
        ['Формула 6/0, любит короткие', true, c1, false, { name: 'Менеджер Мира', isMe: true }, true, true]);
    const xNote = await create(masterX, ACCOUNT, 'Окрашивание 7/1', `p_booking_id => '${mX1}'`);
    assert.deepEqual([xNote.author, xNote.canEdit, xNote.canDelete], [{ name: 'Мастер Икс', isMe: true }, true, true]);
    const yNote = await create(masterY, ACCOUNT, 'Предпочитает утро');
    const viaGuestKey = await create(masterX, 'p:+996700111222', 'Через гостевой ключ');
    assert.equal(await sql(`select c.client_id from public.business_client_notes n join public.business_clients c on c.id = n.business_client_id where n.id = '${viaGuestKey.id}'`),
        confirmed, 'a note via the auto-linked guest key goes to the account row');
    assert.equal(await count(`select count(*) from public.business_clients where biz_id = '${bizA}'`), 1, 'one carrier row for the account');

    const seen = await cardAs(masterX, ACCOUNT);
    assert.deepEqual(seen.notes.map((n) => n.id).slice(0, 1), [mgrNote.id], 'pinned first');
    assert.equal(seen.notes.length, 4);
    const flags = Object.fromEntries(seen.notes.map((n) => [n.id, [n.canEdit, n.canDelete, n.author.isMe]]));
    assert.deepEqual(flags[xNote.id], [true, true, true]);
    assert.deepEqual(flags[yNote.id], [false, false, false]);
    assert.deepEqual(flags[mgrNote.id], [false, false, false]);

    const xEdited = await update(masterX, xNote, 'Окрашивание 7/1, 30 минут', 'false');
    assert.deepEqual([xEdited.body, xEdited.edited], ['Окрашивание 7/1, 30 минут', true]);
    await assert.rejects(update(masterX, yNote, 'чужая', 'false'), /CLIENT_NOTE_FORBIDDEN/, 'a master never edits another\'s note');
    await assert.rejects(remove(masterX, yNote), /CLIENT_NOTE_FORBIDDEN/, 'nor deletes it');
    await assert.rejects(update(masterX, mgrNote, 'чужая', 'true'), /CLIENT_NOTE_FORBIDDEN/);
    await assert.rejects(update(masterZ, xEdited, 'уволен', 'false'), /CLIENT_NOTE_FORBIDDEN/, 'an inactive card writes nothing');
    await assert.rejects(update(managerB, xEdited, 'другой бизнес', 'false'), /CLIENT_NOTE_FORBIDDEN/);
    await assert.rejects(create(masterX, 'p:+996555123456', 'не мой'), /CLIENT_CARD_FORBIDDEN/, 'no note on a client that is not the master\'s');
    const byManager = await update(manager, xEdited, 'Окрашивание 7/1, 35 минут', 'true');
    assert.deepEqual([byManager.pinned, byManager.author.name, byManager.author.isMe, byManager.canEdit], [true, 'Мастер Икс', false, true]);
    assert.deepEqual(await remove(manager, yNote), { ok: true });
    await assert.rejects(remove(manager, yNote), /CLIENT_NOTE_NOT_FOUND/, 'a deleted note is gone');
    assert.deepEqual(await remove(masterX, viaGuestKey), { ok: true }, 'the author deletes their own note');
    console.log('PASS notes: masters write and change their own, managers any; inactive cards and other businesses refused');

    // ---------------------------------------------------------------- concurrency and validation
    await assert.rejects(update(masterX, xEdited, 'устаревшая', 'false'), /CLIENT_NOTE_CONFLICT/, 'a stale updated_at');
    await assert.rejects(update(manager, byManager, 'без даты', 'true', null), /CLIENT_NOTE_CONFLICT/);
    const same = await update(manager, byManager, byManager.body, 'true');
    assert.equal(same.updatedAt, byManager.updatedAt, 'an unchanged save is not an edit');
    const twice = await update(manager, byManager, 'раз', 'true');
    await assert.rejects(update(manager, byManager, 'два', 'true'), /CLIENT_NOTE_CONFLICT/, 'the second editor with the old version');
    for (const bad of ['', '    ', 'x'.repeat(1001), ` ${'я'.repeat(1001)} `]) {
        await assert.rejects(create(manager, ACCOUNT, bad), /CLIENT_NOTE_BAD_BODY/, `body of ${bad.length}`);
        await assert.rejects(update(manager, twice, bad, 'true'), /CLIENT_NOTE_BAD_BODY/);
    }
    assert.equal((await create(manager, ACCOUNT, ` ${'я'.repeat(1000)} `)).body.length, 1000, '1000 after trim is allowed');
    await assert.rejects(create(manager, ACCOUNT, 'чужая запись', `p_booking_id => '${g1}'`), /CLIENT_NOTE_BAD_BOOKING/);
    await assert.rejects(create(manager, ACCOUNT, 'запись B', `p_booking_id => '${bBooking}'`), /CLIENT_NOTE_BAD_BOOKING/);
    await assert.rejects(update(manager, { id: randomUUID(), updatedAt: twice.updatedAt }, 'нет', 'true'), /CLIENT_NOTE_NOT_FOUND/);
    console.log('PASS optimistic concurrency on updated_at; body 1..1000 after trim; the booking must be this client\'s');

    // ---------------------------------------------------------------- closed tables
    for (const table of ['business_clients', 'business_client_notes', 'business_client_audit']) {
        for (const role of ['authenticated', 'anon']) {
            await assert.rejects(sql(`${as(role, manager)} select count(*) from public.${table}`), /permission denied/, `${role} reads ${table}`);
        }
        await assert.rejects(sql(`${as('authenticated', manager)} delete from public.${table}`), /permission denied/);
    }
    await assert.rejects(sql(`${as('authenticated', manager)} insert into public.business_client_notes(biz_id, business_client_id, body, author_user_id)
        select '${bizA}', id, 'direct', '${manager}' from public.business_clients limit 1`), /permission denied/);
    for (const fn of ['business_client_note_create', 'business_client_pinned', 'business_client_audit_page']) {
        assert.equal(await sql(`select has_function_privilege('anon', p.oid, 'execute') from pg_proc p where p.proname = '${fn}'`), 'f', fn);
    }
    assert.equal(await sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname like 'client_card%' and has_function_privilege('authenticated', p.oid, 'execute')`), '0');
    console.log('PASS tables closed to anon and authenticated (read, write); only the definer functions reach them');

    // ---------------------------------------------------------------- journal
    const journal = await audit(manager, ACCOUNT, 'p_limit => 100');
    const actions = journal.items.map((i) => i.action);
    assert.equal(journal.total, journal.items.length);
    assert.deepEqual([actions.filter((a) => a === 'note_created').length, actions.filter((a) => a === 'note_edited').length,
        actions.filter((a) => a === 'note_deleted').length], [5, 3, 2], 'one row per create, effective edit and delete');
    const edit = journal.items.find((i) => i.action === 'note_edited' && i.afterBody === 'Окрашивание 7/1, 35 минут');
    assert.deepEqual([edit.beforeBody, edit.beforePinned, edit.afterPinned, edit.actorName], ['Окрашивание 7/1, 30 минут', false, true, 'Менеджер Мира']);
    const deleted = journal.items.find((i) => i.action === 'note_deleted' && i.beforeBody === 'Предпочитает утро');
    assert.deepEqual([deleted.afterBody, deleted.actorName], [null, 'Менеджер Мира']);
    assert.equal(journal.items.find((i) => i.action === 'note_created' && i.afterBody === 'Окрашивание 7/1').actorName, 'Мастер Икс');
    const paged = await audit(manager, ACCOUNT, 'p_limit => 3, p_offset => 3');
    assert.deepEqual([paged.items.length, paged.total], [3, journal.total]);
    await assert.rejects(audit(masterX, ACCOUNT), /CLIENT_CARD_FORBIDDEN/, 'the journal is for managers');
    await assert.rejects(sql(`update public.business_client_audit set action = 'note_created' where action = 'note_deleted'`), /CLIENT_CARD_AUDIT_IMMUTABLE/);
    await assert.rejects(sql(`update public.business_client_audit set after_body = 'подделка'`), /CLIENT_CARD_AUDIT_IMMUTABLE/);
    await assert.rejects(sql(`delete from public.business_client_audit`), /CLIENT_CARD_AUDIT_IMMUTABLE/);
    await assert.rejects(sql(`truncate public.business_client_audit`), /CLIENT_CARD_AUDIT_IMMUTABLE/);
    console.log('PASS journal: a row per operation with texts before and after, managers only, append-only');

    // ---------------------------------------------------------------- pinned («Важно») per booking
    const pins = (answer) => Object.fromEntries(answer.items.map((i) => [i.bookingId, i.notes.map((n) => n.body)]));
    const mgrPins = pins(await pinned(manager, [c1, mX1, cGuest, g1, bBooking]));
    assert.deepEqual(Object.keys(mgrPins).sort(), [c1, cGuest, mX1].sort(), 'the account\'s bookings, its auto-linked guest booking; not g1 or business B');
    assert.deepEqual(mgrPins[c1].sort(), ['Формула 6/0, любит короткие', 'раз'].sort(), 'the manager\'s pinned note and the master\'s note pinned by the manager');
    assert.deepEqual(Object.keys(pins(await pinned(masterX, [c1, mX1, mY1]))), [mX1], 'a master: own bookings only, the rest silently left out');
    assert.deepEqual((await pinned(managerB, [c1, mX1], bizB)).items, [], 'another business gets nothing for A\'s bookings');
    await assert.rejects(pinned(stranger, [c1]), /CLIENT_CARD_FORBIDDEN/);
    await assert.rejects(pinned(masterZ, [mZ1]), /CLIENT_CARD_FORBIDDEN/);
    await assert.rejects(rpc(manager, `public.business_client_pinned('${bizA}', '{}'::uuid[])`), /CLIENT_CARD_BAD_BOOKINGS/);
    await assert.rejects(rpc(manager, `public.business_client_pinned('${bizA}', array(select gen_random_uuid() from generate_series(1, 201)))`), /CLIENT_CARD_BAD_BOOKINGS/);
    console.log('PASS pinned: per booking with the auto-link, masters only their bookings, scoped to the business, 1..200');

    // ---------------------------------------------------------------- another business
    const cardB = await cardAs(managerB, ACCOUNT, bizB);
    assert.deepEqual(cardB.notes, [], 'A\'s notes never show in B');
    const bNote = await create(managerB, ACCOUNT, 'Заметка B', '', bizB);
    assert.ok(!(await card(ACCOUNT)).notes.some((n) => n.id === bNote.id), 'nor B\'s in A');
    await assert.rejects(rpc(manager, `public.business_client_note_delete('${bizA}', '${bNote.id}')`), /CLIENT_NOTE_NOT_FOUND/, 'A cannot delete B\'s note');
    console.log('PASS businesses are isolated: cards, notes and deletes');

    // ---------------------------------------------------------------- account deletion (guest card of the confirmed phone too)
    // guestOnly's phone +996700999888 was a guest card; a guest note is written there, then the account books itself
    // here: the account card shows the guest card's note (auto-link) and its own.
    const guestNote = await create(manager, 'p:+996700999888', 'Гостевая заметка', 'p_pinned => true');
    await sql(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at)
        values ${row(guestOnlyOwn, bizA, branchA, haircut, staffX, guestOnly, null, null, 'paid', -1)}`);
    const linked = await card(`a:${guestOnly}`);
    assert.deepEqual(linked.notes.map((n) => n.id), [guestNote.id], 'the account card shows the note of its confirmed phone\'s guest card');
    const ownNote = await create(manager, `a:${guestOnly}`, 'Заметка аккаунта');
    assert.equal((await card(`a:${guestOnly}`)).notes.length, 2);
    assert.ok(Object.keys(pins(await pinned(manager, [guestOnlyOwn]))).includes(guestOnlyOwn));
    const guestCards = (await sql(`select string_agg(id::text, ',' order by created_at) from public.business_clients
        where client_id = '${guestOnly}' or phone_e164 = '+996700999888'`)).split(',');
    assert.equal(guestCards.length, 2);
    await sql(`insert into public.account_deletion_requests(user_id, scheduled_for) values ('${guestOnly}', now() - interval '1 day');`);
    assert.equal(await sql(`select public.finalize_due_account_deletions(10)`), '1');
    assert.equal(await sql(`select status from public.account_deletion_requests where user_id = '${guestOnly}'`), 'completed');
    assert.equal(await count(`select count(*) from public.business_client_notes where id in ('${guestNote.id}', '${ownNote.id}')`), 0, 'notes are deleted, not soft-deleted');
    assert.equal(await sql(`select string_agg(format('%s|%s|%s', anonymized_at is not null, client_id is null, phone_e164 is null), ',')
        from public.business_clients where id in ('${guestCards.join("','")}')`), 't|t|t,t|t|t');
    assert.equal(await count(`select count(*) from public.business_client_audit where business_client_id in ('${guestCards.join("','")}')
        and (before_body is not null or after_body is not null)`), 0, 'journal texts are erased');
    assert.equal(await count(`select count(*) from public.business_client_audit where business_client_id in ('${guestCards.join("','")}')
        and action = 'card_anonymized'`), 2, 'one card_anonymized per card');
    assert.equal(await count(`select count(*) from public.business_client_audit where business_client_id in ('${guestCards.join("','")}')
        and action = 'note_created'`), 2, 'the facts stay');
    assert.deepEqual((await card('p:+996700999888')).notes, [], 'the guest key no longer shows the notes');
    assert.equal((await card(ACCOUNT)).notes.length, 3, 'other clients keep theirs');
    console.log('PASS account deletion deletes notes of the account and of its confirmed phone\'s guest card, anonymises, keeps facts');

    // ---------------------------------------------------------------- business deletion removes its journal
    await sql(`delete from public.businesses where id = '${bizB}'`);
    assert.equal(await count(`select count(*) from public.business_client_audit where biz_id = '${bizB}'`), 0);
    assert.equal(await count(`select count(*) from public.business_client_notes where biz_id = '${bizB}'`), 0);
    console.log('PASS a deleted business takes its cards, notes and journal with it');

    // ---------------------------------------------------------------- the 7-year job: lapsed guest cards
    const lapsed = await create(manager, 'p:+996700444555', 'Старый гость, формула 5/0', `p_booking_id => '${oldGuest}'`);
    const fresh = await create(manager, 'p:+996555123456', 'Айгерим: аллергии нет', 'p_pinned => true');
    assert.deepEqual((await pinned(masterX, [mXHold])).items, [], 'no pins for a master on a hold booking: the card is closed to them too');
    assert.deepEqual(Object.keys(pins(await pinned(manager, [mXHold]))), [mXHold], 'a manager sees them');
    // An account removed by the platform admin (Auth delete, FK set null): its card keeps neither account nor phone.
    const [orphan, orphanBooking] = [id(), id()];
    await sql(`insert into auth.users(id) values ('${orphan}');
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at)
        values ${row(orphanBooking, bizA, branchA, haircut, staffX, orphan, null, null, 'paid', -3)}`);
    const orphanNote = await create(manager, `a:${orphan}`, 'Заметка об аккаунте, удалённом администратором');
    await sql(`delete from auth.users where id = '${orphan}'`);
    await sql(`update public.bookings set start_at = now() - interval '3000 days', end_at = now() - interval '2999 days' where id = '${oldGuest}'`);
    assert.equal(await sql(`select public.anonymize_old_bookings_pii(2555) > 0`), 't');
    assert.equal(await count(`select count(*) from public.business_client_notes where id = '${lapsed.id}'`), 0, 'a guest with no booking left loses notes');
    assert.equal(await count(`select count(*) from public.business_client_notes where id = '${fresh.id}'`), 1, 'a guest with recent bookings keeps them');
    assert.equal(await count(`select count(*) from public.business_client_notes where id = '${orphanNote.id}'`), 0, 'an orphaned account card loses its notes');
    assert.equal(await count(`select count(*) from public.business_client_audit a join public.business_clients c on c.id = a.business_client_id
        where a.action = 'card_anonymized' and c.anonymized_at is not null and c.biz_id = '${bizA}'`), 4, 'guestOnly\'s two cards, the lapsed one and the orphan');
    assert.equal((await card(ACCOUNT)).notes.length, 3, 'account cards are not touched by the job');
    console.log('PASS the 7-year job anonymises guest cards whose phone is on no booking any more and orphaned account cards');
}


(async () => {
    try {
        await docker(['run', '--detach', '--rm', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
        created = true;
        let ready = false;
        for (let i = 0; i < 120; i += 1) {
            try {
                if (await docker(['exec', container, 'cat', '/proc/1/comm']) === 'postgres') {
                    await docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
                    ready = true;
                    break;
                }
            } catch { /* still starting */ }
            await new Promise((r) => setTimeout(r, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            ${SUPABASE_DEFAULT_PRIVILEGES}
            create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid $$;
            create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
            grant usage on schema auth to anon, authenticated, service_role;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text unique, phone_confirmed_at timestamptz, email text,
                email_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text);
            create table public.branches(id uuid primary key, biz_id uuid, name text);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text, is_active boolean default true);
            create table public.services(id uuid primary key, biz_id uuid, name_ru text not null, name_ky text, name_en text);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null,
                service_id uuid not null, staff_id uuid not null, client_id uuid, client_name text, client_phone text, client_email text,
                status public.booking_status not null, start_at timestamptz not null, end_at timestamptz not null);
            create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null,
                service_id uuid not null, duration_min integer not null default 30, order_index integer default 0 not null);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), booking_id uuid,
                service_amount numeric not null default 0, discount_amount numeric not null default 0, package_amount numeric not null default 0,
                tip_amount numeric not null default 0, consumables_amount numeric not null default 0, payment_method text not null default 'cash',
                note text, created_at timestamptz default now());
            create table public.visit_package_plans(id uuid primary key, biz_id uuid, name_ru text, name_ky text, name_en text, visit_count integer);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid,
                remaining_visits integer, visits_total integer, valid_until date, sale_price numeric, refund_amount numeric,
                cancelled_at timestamptz, plan_name_ru text, plan_name_ky text, plan_name_en text, client_name text,
                purchased_at timestamptz default now());
            create table public.client_visit_package_uses(id uuid primary key default gen_random_uuid(), booking_id uuid, reverted_at timestamptz);
            create table public.reviews(id uuid primary key default gen_random_uuid(), booking_id uuid, client_id uuid, rating smallint, created_at timestamptz default now());
            create table public.account_deletion_requests(user_id uuid primary key, status text not null default 'pending',
                scheduled_for timestamptz not null default now(), completed_at timestamptz, updated_at timestamptz);
            create table public.user_current_business(user_id uuid primary key, biz_id uuid);
            grant select on all tables in schema public to anon, authenticated;`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'public.finance_business_timezone(uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(read('20261228090000_business_client_card.sql'));
        await sql(read('20261228100000_business_client_notes.sql'));
        // The two retention functions it redefines exist here first: give them their production ACL (20261110132000).
        await sql(`revoke all on function public.anonymize_old_bookings_pii(integer), public.finalize_due_account_deletions(integer) from public, anon, authenticated;
            grant execute on function public.anonymize_old_bookings_pii(integer), public.finalize_due_account_deletions(integer) to service_role;`);

        const R = { manager: id(), admin: id(), staff: id(), client: id(), superAdmin: id() };
        // Bookings: [bookingId, biz, branch, service, staff, client, name, phone, email, status, start (days from today)]
        const bookings = [];
        const booking = (row) => { const bid = id(); bookings.push({ id: bid, biz: bizA, branch: branchA, service: haircut, staff: staffA, ...row }); return bid; };
        // Guest Айгерим: two spellings of one phone.
        const g1 = booking({ name: 'Айгерим', phone: '0555 12-34-56', status: 'paid', day: -30 });
        const g2 = booking({ name: 'Айгерим Т.', phone: '+996555123456', status: 'no_show', day: -10, staff: staffA2 });
        // A guest without a parseable phone has no card.
        booking({ name: 'Без телефона', phone: 'нет', status: 'paid', day: -5 });
        booking({ name: 'Пусто', phone: null, status: 'paid', day: -5 });
        // The confirmed account: its own bookings plus a guest booking with its confirmed phone typed locally.
        const c1 = booking({ client: confirmed, name: '', status: 'paid', day: -60 });
        const c2 = booking({ client: confirmed, name: null, status: 'paid', day: -20, service: color });
        const c3 = booking({ client: confirmed, status: 'paid', day: -15 });
        booking({ client: confirmed, status: 'cancelled', day: -12 });
        const cGuest = booking({ name: 'Жылдыз гость', phone: '0700 111 222', email: 'guest@example.test', status: 'paid', day: -40 });
        const cFuture = booking({ client: confirmed, status: 'confirmed', day: 3 });
        const cNoLine = booking({ client: confirmed, status: 'paid', day: -2 });
        // Unconfirmed phone: its guest booking stays a separate guest card.
        booking({ client: unconfirmed, name: 'Unconfirmed', status: 'paid', day: -8 });
        booking({ name: 'Гость 333', phone: '+996700333444', status: 'paid', day: -9 });
        // Profile phone only: never merged.
        booking({ client: profileOnly, status: 'hold', day: 5 });
        booking({ name: 'Гость 555', phone: '+996700555666', status: 'confirmed', day: 6 });
        // The team: the master's own account and a guest booking with a staff card's phone.
        booking({ client: teamClient, name: 'Мастер как клиент', status: 'paid', day: -3 });
        booking({ name: 'Телефон мастера', phone: '0777 000 111', status: 'paid', day: -3 });
        // An account with no bookings of its own and no package here: only a guest booking with its confirmed phone.
        booking({ name: 'Гость с аккаунтом', phone: '0700 999 888', status: 'paid', day: -4 });
        // Business B: the same confirmed account and the same guest phone.
        booking({ biz: bizB, branch: branchB, service: serviceB, staff: staffB, client: confirmed, status: 'paid', day: -1 });
        booking({ biz: bizB, branch: branchB, service: serviceB, staff: staffB, name: 'Айгерим', phone: '+996555123456', status: 'paid', day: -1 });

        const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
        await sql(`insert into public.roles values ('${R.manager}', 'manager', 'business'), ('${R.admin}', 'admin', 'business'),
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.businesses values ('${bizA}', '${owner}', 'Asia/Bishkek'), ('${bizB}', '${managerB}', null);
            insert into public.branches values ('${branchA}', '${bizA}', 'Центр'), ('${branchB}', '${bizB}', 'B');
            insert into public.user_roles values ('${admin}', '${R.admin}', '${bizA}'), ('${manager}', '${R.manager}', '${bizA}'),
                ('${master}', '${R.staff}', '${bizA}'), ('${teamClient}', '${R.staff}', '${bizA}'),
                ('${managerB}', '${R.manager}', '${bizB}'), ('${stranger}', '${R.client}', '${bizA}');
            insert into public.user_global_roles values ('${superAdmin}', '${R.superAdmin}');
            insert into auth.users values
                ('${confirmed}', '996700111222', now(), 'zhyldyz@example.test', now(), null),
                ('${unconfirmed}', '996700333444', null, null, null, null),
                ('${profileOnly}', null, null, null, null, null),
                ('${teamClient}', null, null, null, null, null),
                ('${packageOnly}', null, null, null, null, null),
                ('${guestOnly}', '996700999888', now(), null, null, null);
            insert into public.profiles values ('${confirmed}', 'Жылдыз Профиль', null), ('${profileOnly}', 'Профиль', '+996700555666');
            insert into public.staff values ('${staffA}', '${bizA}', 'Адахан', null, null), ('${staffA2}', '${bizA}', 'Второй', null, '+996777000111'),
                ('${staffMaster}', '${bizA}', 'Мастер', '${teamClient}', null), ('${staffB}', '${bizB}', 'Мастер B', null, null);
            insert into public.services values ('${haircut}', '${bizA}', 'Стрижка', 'Чач кыркуу', 'Haircut'),
                ('${color}', '${bizA}', 'Окрашивание', null, 'Coloring'), ('${serviceB}', '${bizB}', 'Стрижка B', null, null);
            insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, client_email, status, start_at, end_at) values
            ${bookings.map((b) => `('${b.id}', '${b.biz}', '${b.branch}', '${b.service}', '${b.staff}', ${q(b.client)}, ${q(b.name)}, ${q(b.phone)}, ${q(b.email)},
                '${b.status}', date_trunc('day', now()) + interval '${b.day} days' + interval '10 hours', date_trunc('day', now()) + interval '${b.day} days' + interval '11 hours')`).join(',\n')};
            -- c2 is a complex booking: coloring then haircut.
            insert into public.booking_services(booking_id, service_id, order_index) values ('${c2}', '${color}', 0), ('${c2}', '${haircut}', 1);
            -- Shift lines. c1: cash after a 200 discount, a 100 tip -> 1000. c2: wholly by package -> 0.
            -- c3: card 1500 with a 500 prepaid part -> 1000. cGuest (merged): 700. g1: 900. cNoLine: none.
            insert into public.staff_shift_items(booking_id, service_amount, discount_amount, package_amount, tip_amount, consumables_amount, payment_method, note) values
                ('${c1}', 1000, 200, 0, 100, 50, 'cash', 'Формула 6/0'),
                ('${c2}', 800, 0, 800, 0, 0, 'package', null),
                ('${c3}', 1500, 0, 500, 0, 0, 'card', '  '),
                ('${cGuest}', 700, 0, 0, 0, 0, 'transfer', null),
                ('${g1}', 900, 0, 0, 0, 0, 'cash', null);
            insert into public.client_visit_package_uses(booking_id, reverted_at) values ('${c3}', null), ('${g1}', now());
            insert into public.reviews(booking_id, rating) values ('${c1}', 5);
            insert into public.visit_package_plans values ('${planA}', '${bizA}', 'Пять стрижек', 'Беш чач кыркуу', null, 5), ('${planB}', '${bizB}', 'B plan', null, null, 5);
            -- Sales: 4000 active; 3000 cancelled with a 1000 refund -> 2000; a free card -> 0; an expired one 500; B's plan never counts.
            insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, refund_amount, cancelled_at, plan_name_ru, plan_name_ky) values
                ('${confirmed}', '${planA}', 3, 5, current_date + 30, 4000, null, null, 'Пять стрижек', 'Беш чач кыркуу'),
                ('${confirmed}', '${planA}', 0, 5, current_date + 30, 3000, 1000, now(), 'Пять стрижек', null),
                ('${confirmed}', '${planA}', 2, null, current_date + 10, null, null, null, 'Клубная карта', null),
                ('${confirmed}', '${planA}', 4, 5, current_date - 1, 500, null, null, 'Старый', null),
                ('${confirmed}', '${planB}', 5, 5, current_date + 30, 9999, null, null, 'B plan', null);
            -- S1: a package sold to an account that never booked here.
            insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, plan_name_ru, client_name) values
                ('${packageOnly}', '${planA}', 5, 5, current_date + 60, 2500, 'Пять стрижек', 'Пакетный клиент');`);
        console.log('PASS fixture');

        const page = async (args = '', who = manager) => JSON.parse(await sql(`${as('authenticated', who)} select public.business_clients_page('${bizA}'${args ? `, ${args}` : ''})::text`));
        const card = async (key, args = '', who = manager) => JSON.parse(await sql(`${as('authenticated', who)} select public.business_client_card('${bizA}', '${key}'${args ? `, ${args}` : ''})::text`));
        const byKey = (list) => Object.fromEntries(list.items.map((item) => [item.key, item]));

        // ---------------------------------------------------------------- access
        for (const who of [owner, admin, manager, superAdmin]) {
            assert.ok((await page('', who)).total > 0, `list for ${who}`);
            assert.equal((await card(`a:${confirmed}`, '', who)).client.key, `a:${confirmed}`);
        }
        assert.ok(JSON.parse(await sql(`${as('service_role')} select public.business_clients_page('${bizA}')::text`)).total > 0);
        for (const who of [master, managerB, stranger, teamClient]) {
            await assert.rejects(page('', who), /CLIENT_CARD_FORBIDDEN/, `list refused for ${who}`);
            await assert.rejects(card(`a:${confirmed}`, '', who), /CLIENT_CARD_FORBIDDEN/, `card refused for ${who}`);
        }
        await assert.rejects(sql(`${as('anon')} select public.business_clients_page('${bizA}')`), /permission denied for function/);
        await assert.rejects(sql(`${as('anon')} select public.business_client_card('${bizA}', 'a:${confirmed}')`), /permission denied for function/);
        // Business B's manager reads B, never A's history of the same client.
        const cardB = JSON.parse(await sql(`${as('authenticated', managerB)} select public.business_client_card('${bizB}', 'a:${confirmed}')::text`));
        assert.equal(cardB.summary.visits, 1);
        assert.equal(cardB.summary.spent, 9999, "only B's own package sale");
        assert.equal(cardB.timezone, 'Asia/Bishkek');
        console.log('PASS access: owner/admin/manager/platform admin read; master, another business, a client and anon are refused');

        // ---------------------------------------------------------------- guests grouped by phone
        const all = await page(`p_limit => 100`);
        const items = byKey(all);
        const guest = items['p:+996555123456'];
        assert.ok(guest, 'one guest card for both spellings');
        assert.equal(all.items.filter((item) => item.phone === '+996555123456').length, 1);
        assert.deepEqual([guest.kind, guest.name, guest.visits, guest.noShows, guest.spent], ['guest', 'Айгерим Т.', 1, 1, 900]);
        const guestCard = await card('p:+996555123456');
        assert.deepEqual(guestCard.history.map((row) => row.bookingId).sort(), [g1, g2].sort());
        assert.equal(guestCard.history.find((row) => row.bookingId === g1).paidByPackage, false, 'a reverted use is not a package visit');
        assert.ok(!all.items.some((item) => item.name === 'Без телефона' || item.name === 'Пусто'), 'no card without a phone');
        console.log('PASS guest phone grouping: «0555 12-34-56» and «+996555123456» are one card; no phone, no card');

        // ---------------------------------------------------------------- the confirmed-phone merge rule
        const account = items[`a:${confirmed}`];
        assert.equal(items['p:+996700111222'], undefined, 'the guest booking with the confirmed phone joins the account');
        assert.deepEqual([account.kind, account.name, account.phone, account.email], ['account', 'Жылдыз Профиль', '+996700111222', 'zhyldyz@example.test']);
        assert.equal(account.visits, 5, 'c1, c2, c3, cNoLine and the merged guest visit');
        assert.equal(account.cancellations, 1);
        const merged = await card('p:+996700111222');
        assert.equal(merged.client.key, `a:${confirmed}`, 'a merged guest key opens the account card');
        assert.ok(merged.history.some((row) => row.bookingId === cGuest));
        assert.ok(items['p:+996700333444'] && items[`a:${unconfirmed}`], 'an unconfirmed phone never merges');
        assert.equal(items[`a:${unconfirmed}`].phone, null);
        assert.ok(items['p:+996700555666'] && items[`a:${profileOnly}`], 'a profile phone never merges');
        console.log('PASS confirmed-phone merge: only auth.users.phone with phone_confirmed_at joins guest bookings to an account');

        // ---------------------------------------------------------------- spent
        // Lines 1000 (c1) + 0 (c2 package) + 1000 (c3 card minus prepaid) + 700 (merged guest) + packages 4000 + (3000 - 1000) + 0 + 500 (expired, still paid).
        assert.equal(account.spent, 9200);
        assert.equal(account.activePackages, 2, 'the 4000 package and the free card; not cancelled, expired or of business B');
        const full = await card(`a:${confirmed}`);
        assert.equal(full.summary.spent, 9200);
        const row = (bid) => full.history.find((item) => item.bookingId === bid);
        assert.deepEqual([row(c1).amount, row(c1).paidByPackage, row(c1).rating, row(c1).shiftNote], [1000, false, 5, 'Формула 6/0']);
        assert.deepEqual([row(c2).amount, row(c2).paidByPackage], [800, true]);
        assert.deepEqual([row(c3).amount, row(c3).paidByPackage, row(c3).shiftNote], [1500, true, null]);
        assert.deepEqual([row(cNoLine).amount, row(cNoLine).paidByPackage, row(cNoLine).rating], [null, false, null]);
        console.log('PASS spent: lines after discount without prepaid parts, tips and consumables out, package sales net of refunds');

        // ---------------------------------------------------------------- the card
        assert.deepEqual(full.upcoming.map((item) => item.bookingId), [cFuture]);
        assert.equal(full.historyTotal, 6);
        assert.ok(!full.history.some((item) => item.bookingId === cFuture));
        assert.deepEqual(row(c2).services, ['Окрашивание', 'Стрижка']);
        assert.deepEqual([row(c1).branchName, row(c1).staffName, row(c1).status], ['Центр', 'Адахан', 'paid']);
        assert.equal(full.summary.favoriteStaffName, 'Адахан');
        assert.equal(full.summary.favoriteServiceName, 'Стрижка');
        assert.deepEqual(full.packages.map((p) => [p.planName, p.remaining, p.total]), [['Клубная карта', 2, 5], ['Пять стрижек', 3, 5]]);
        const ky = await card(`a:${confirmed}`, `p_locale => 'ky'`);
        assert.deepEqual(ky.history.find((item) => item.bookingId === c2).services, ['Окрашивание', 'Чач кыркуу']);
        assert.ok(ky.packages.some((p) => p.planName === 'Беш чач кыркуу'));
        const en = await card(`a:${confirmed}`, `p_locale => 'en'`);
        assert.deepEqual(en.history.find((item) => item.bookingId === c2).services, ['Coloring', 'Haircut']);
        const first = await card(`a:${confirmed}`, `p_history_limit => 4`);
        const second = await card(`a:${confirmed}`, `p_history_limit => 4, p_history_offset => 4`);
        assert.deepEqual([first.history.length, second.history.length, second.historyTotal], [4, 2, 6]);
        assert.equal(new Set([...first.history, ...second.history].map((item) => item.bookingId)).size, 6);
        await assert.rejects(card(`a:${randomUUID()}`), /CLIENT_CARD_NOT_FOUND/);
        await assert.rejects(card('p:+996555000000'), /CLIENT_CARD_NOT_FOUND/);
        for (const bad of ['x', `a:${confirmed}x`, 'p:0555123456', 'p:+99655512345', '']) {
            await assert.rejects(card(bad), /CLIENT_CARD_BAD_KEY/, bad);
        }
        console.log('PASS card: upcoming, paged history, localized services, favourites, active packages, 404 and bad keys');

        // ---------------------------------------------------------------- the team is hidden
        assert.equal(items[`a:${teamClient}`], undefined, 'a master of the business booked as a client');
        assert.equal(items['p:+996777000111'], undefined, 'a guest booking with a staff card phone');
        await assert.rejects(card(`a:${teamClient}`), /CLIENT_CARD_NOT_FOUND/, 'a team account has no card');
        await assert.rejects(card('p:+996777000111'), /CLIENT_CARD_NOT_FOUND/, 'a staff card phone has no card');
        console.log('PASS team members are not listed and have no card');

        // ---------------------------------------------------------------- a package buyer without bookings (S1, N1)
        const buyer = items[`a:${packageOnly}`];
        assert.deepEqual([buyer.kind, buyer.name, buyer.visits, buyer.spent, buyer.activePackages, buyer.firstVisitAt, buyer.lastVisitAt],
            ['account', 'Пакетный клиент', 0, 2500, 1, null, null]);
        const buyerCard = await card(`a:${packageOnly}`);
        assert.deepEqual([buyerCard.client.name, buyerCard.summary.visits, buyerCard.summary.spent, buyerCard.historyTotal,
            buyerCard.history.length, buyerCard.upcoming.length, buyerCard.packages.length, buyerCard.summary.favoriteStaffName],
            ['Пакетный клиент', 0, 2500, 0, 0, 0, 1, null]);
        // N1: an account is never opened only through guest bookings with its confirmed phone; the guest key opens them.
        await assert.rejects(card(`a:${guestOnly}`), /CLIENT_CARD_NOT_FOUND/);
        assert.equal(items[`a:${guestOnly}`], undefined);
        assert.equal(items['p:+996700999888'].kind, 'guest');
        const guestOnlyCard = await card('p:+996700999888');
        assert.deepEqual([guestOnlyCard.client.key, guestOnlyCard.client.kind, guestOnlyCard.summary.visits], ['p:+996700999888', 'guest', 1]);
        // Another business never sees the buyer.
        await assert.rejects(sql(`${as('authenticated', managerB)} select public.business_client_card('${bizB}', 'a:${packageOnly}')`), /CLIENT_CARD_NOT_FOUND/);
        console.log('PASS a package buyer without bookings has a row and a card; an account is not opened through guest bookings alone');

        // ---------------------------------------------------------------- search, sort, pages
        const keys = async (args) => (await page(args)).items.map((item) => item.key).sort();
        assert.deepEqual(await keys(`p_search => '555 12'`), ['p:+996555123456']);
        assert.deepEqual(await keys(`p_search => '0555123'`), ['p:+996555123456']);
        assert.deepEqual(await keys(`p_search => 'жылдыз'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => 'guest@example'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => 'ZHYLDYZ@'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => '%'`), []);
        assert.equal((await page(`p_sort => 'spent'`)).items[0].key, `a:${confirmed}`);
        assert.equal((await page(`p_sort => 'visits'`)).items[0].key, `a:${confirmed}`);
        await assert.rejects(page(`p_sort => 'name'`), /CLIENT_CARD_BAD_SORT/);
        const pages = await Promise.all([0, 2, 4].map((offset) => page(`p_limit => 2, p_offset => ${offset}`)));
        assert.equal(new Set(pages.flatMap((p) => p.items.map((item) => item.key))).size, Math.min(6, all.total));
        assert.ok(pages.every((p) => p.total === all.total));
        assert.equal(all.total, 8, 'guest 555, the account, unconfirmed + its guest, profile-only + its guest, the package buyer, guest 999');
        console.log('PASS search over name, phone formats and e-mail; sort; disjoint pages with the total');

        // ---------------------------------------------------------------- definer settings and a large business
        assert.equal(await sql(`select string_agg(proname || ':' || prosecdef::text || ',' || provolatile::text || ',' || array_to_string(proconfig, ';'), ' ' order by proname)
            from pg_proc where proname in ('business_clients_page', 'business_client_card')`),
            'business_client_card:true,s,search_path=pg_catalog, public business_clients_page:true,s,search_path=pg_catalog, public');
        await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at)
            select '${bizA}', '${branchA}', '${haircut}', '${staffA}', 'Нагрузка ' || (n % 4000), '+996779' || lpad((n % 4000)::text, 6, '0'), 'paid',
                   timestamptz '2024-01-01' + n * interval '1 hour', timestamptz '2024-01-01' + n * interval '1 hour' + interval '30 minutes'
              from generate_series(1, 20000) n; analyze public.bookings;`);
        const started = Date.now();
        const heavy = await page(`p_search => 'нагрузка 399'`);
        const listed = await page('');
        const elapsed = Date.now() - started;
        assert.equal(heavy.total, 11);
        assert.equal(listed.total, 4008);
        assert.ok(elapsed < 10000, `two list reads took ${elapsed} ms`);

        await stepTwo({ sql, as, card, R, bookings: { c1, c2, cGuest, g1, cFuture } });

        await assertLiveFunctions(sql, { suite: 'test-business-client-card-isolated.cjs' });
        console.log(`business client card: ok (20k bookings / 4k clients: search + list ${elapsed} ms incl. docker exec)`);
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
