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
const { applyMigrationFunctionsWhereExist, applyStatusCorrection, assertLiveFunctions, installClientNote, liveFunctionSql, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');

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
    assert.deepEqual(asMaster.viewer, { role: 'staff', canSeeMoney: false, canManageAllNotes: false, canMerge: false, canDeleteGuestData: false });
    assert.equal(asMaster.summary.spent, null, 'a master sees no total');
    assert.equal(asMaster.history.find((v) => v.bookingId === mX1).amount, 1500, 'the master\'s own visit keeps its amount');
    assert.equal(asMaster.history.find((v) => v.bookingId === c1).amount, null, 'another master\'s visit hides it');
    assert.equal(asMaster.historyTotal, 8, 'the whole history of the business');
    assert.ok(asMaster.upcoming.some((v) => v.bookingId === mY1), 'upcoming bookings with other masters too');
    assert.equal((await cardAs(masterX, 'p:+996700111222')).client.key, ACCOUNT, 'the auto-linked guest key opens the account for a master');
    const asManager = await card(ACCOUNT);
    assert.deepEqual(asManager.viewer, { role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: true, canDeleteGuestData: false });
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
    await sql(`update public.bookings set client_note = 'Пожелание к визиту' where id in ('${guestOnlyOwn}', '${c1}');
        insert into public.account_deletion_requests(user_id, scheduled_for) values ('${guestOnly}', now() - interval '1 day');`);
    assert.equal(await sql(`select public.finalize_due_account_deletions(10)`), '1');
    assert.equal(await sql(`select status from public.account_deletion_requests where user_id = '${guestOnly}'`), 'completed');
    assert.equal(await count(`select count(*) from public.business_client_notes where id in ('${guestNote.id}', '${ownNote.id}')`), 0, 'notes are deleted, not soft-deleted');
    assert.equal(await sql(`select string_agg(coalesce(client_note, '-'), ',' order by id = '${c1}') from public.bookings where id in ('${guestOnlyOwn}', '${c1}')`), '-,Пожелание к визиту',
        'the wish leaves with the account; another client keeps theirs');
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
    // An account that went without private.forget_account (Auth delete before 20261231890000, FK set null): its card keeps neither account nor phone.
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

// ------------------------------------------------------------------------------------------------ step 3
// 20261228110000: manual merge and unmerge, «возможно, тот же клиент», the guest's data deletion, the merge-aware
// list / card / pins / master access, account deletion and the 7-year job with merged cards, another business.
async function stepThree({ sql, as, page, R }) {
    const lit = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
    const rpc = async (who, call) => JSON.parse(await sql(`${as('authenticated', who)} select ${call}::text`));
    const count = async (query) => Number(await sql(query));
    const [bizC, branchC, managerC, masterP, masterQ, staffP, staffQ, staffC] = [id(), id(), id(), id(), id(), id(), id(), id()];
    const [acc3, acc4] = [id(), id()];
    const PH = (n) => `+9967010000${String(n).padStart(2, '0')}`;
    const G = (n) => `p:${PH(n)}`;
    const at = (day) => `date_trunc('day', now()) + interval '${day} days' + interval '12 hours'`;
    const bookingIds = {};
    const book = (tag, { biz = bizA, branch = branchA, service = haircut, staff = staffP, client = null, name = null, phone = null,
        email = null, status = 'paid', day = -5 }) => {
        const bid = id();
        bookingIds[tag] = bid;
        return `('${bid}', '${biz}', '${branch}', '${service}', '${staff}', ${lit(client)}, ${lit(name)}, ${lit(phone)}, ${lit(email)}, '${status}', ${at(day)}, ${at(day)} + interval '1 hour')`;
    };
    const rows = [
        book('g1a', { name: 'Нурлан Асанов', phone: '0701 000 001', email: 'nurlan@example.test', day: -20 }),
        book('g1b', { name: 'Нурлан Асанов', phone: PH(1), day: -10 }),
        book('g2a', { name: 'нурлан   асанов', phone: PH(2), staff: staffQ, day: -8 }),
        book('g2b', { name: 'Нурлан Асанов', phone: PH(2), staff: staffQ, status: 'no_show', day: -6 }),
        book('g3a', { name: 'Нурлан Асанов', phone: PH(3), day: -7 }),
        book('acc3', { client: acc3, day: -4 }),
        book('acc4', { client: acc4, day: -3 }),
        book('g4', { name: 'Алёна', phone: PH(4), day: -2 }),
        book('g5', { name: '  алена ', phone: PH(5), day: -2 }),
        book('del', { name: 'Удалённый пользователь', phone: PH(6), day: -2 }),
        book('del2', { name: 'Удалённый пользователь', phone: PH(7), day: -2 }),
        book('old6', { name: 'Старый Шесть', phone: PH(8), day: -3000 }),
        book('root7', { name: 'Корень Семь', phone: PH(9), day: -1 }),
        book('old8', { name: 'Старый корень', phone: PH(10), day: -3000 }),
        book('kid9', { name: 'Свежий ребёнок', phone: PH(11), day: -1 }),
        book('c1', { biz: bizC, branch: branchC, service: haircut, staff: staffC, name: 'Нурлан Асанов', phone: PH(1), day: -1 }),
    ];
    await sql(`insert into public.businesses values ('${bizC}', '${managerC}', 'Asia/Bishkek');
        insert into public.branches values ('${branchC}', '${bizC}', 'C');
        insert into public.staff values ('${staffP}', '${bizA}', 'Мастер Пэ', '${masterP}', null, true),
            ('${staffQ}', '${bizA}', 'Мастер Кью', '${masterQ}', null, true), ('${staffC}', '${bizC}', 'Мастер Це', null, null, true);
        insert into public.user_roles values ('${masterP}', '${R.staff}', '${bizA}'), ('${masterQ}', '${R.staff}', '${bizA}');
        insert into auth.users values ('${acc3}', null, null, null, null, null), ('${acc4}', null, null, null, null, null);
        insert into public.profiles values ('${acc3}', 'Нурлан Асанов', null), ('${acc4}', 'Нурлан  Асанов', null);
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, client_email, status, start_at, end_at) values
        ${rows.join(',\n')};`);
    const B = bookingIds;
    const card = (key, who = manager, biz = bizA) => rpc(who, `public.business_client_card('${biz}', '${key}')`);
    const merge = (src, dst, who = manager, biz = bizA) => rpc(who, `public.business_client_merge('${biz}', ${lit(src)}, ${lit(dst)})`);
    const unmerge = (key, who = manager) => rpc(who, `public.business_client_unmerge('${bizA}', ${lit(key)})`);
    const erase = (key, last4, who = manager) => rpc(who, `public.business_client_delete_guest_data('${bizA}', ${lit(key)}, ${lit(last4)})`);
    const note = (who, key, body, extra = '') =>
        rpc(who, `public.business_client_note_create('${bizA}', '${key}', ${lit(body)}${extra ? `, ${extra}` : ''})`).then((r) => r.note);
    const pinned = (who, ids) => rpc(who, `public.business_client_pinned('${bizA}', array[${ids.map((x) => `'${x}'`).join(', ')}]::uuid[])`);
    const pins = (answer) => Object.fromEntries(answer.items.map((i) => [i.bookingId, i.notes.map((n) => n.body)]));
    const list = async (search) => Object.fromEntries((await page(`p_search => ${lit(search)}, p_limit => 100`)).items.map((i) => [i.key, i]));
    const invalid = (reason) => (error) => {
        assert.match(error.message, /CLIENT_MERGE_INVALID/);
        assert.match(error.message, new RegExp(`DETAIL:\\s+${reason}`), `reason ${reason}: ${error.message}`);
        return true;
    };

    // ---------------------------------------------------------------- «возможно, тот же клиент» and the rights
    const g1 = await card(G(1));
    assert.deepEqual([g1.viewer.canMerge, g1.viewer.canDeleteGuestData], [true, true]);
    assert.deepEqual(g1.merged, []);
    assert.equal(g1.client.maskedPhone, '+996 *** 0001', 'managers get the open card\'s masked phone');
    const sugg = Object.fromEntries(g1.suggestions.map((s) => [s.key, s]));
    assert.deepEqual(Object.keys(sugg).sort(), [G(2), G(3), `a:${acc3}`, `a:${acc4}`].sort(), 'same normalized name, this business only');
    assert.deepEqual([sugg[G(2)].kind, sugg[G(2)].maskedPhone, sugg[G(2)].visits, sugg[G(2)].name], ['guest', '+996 *** 0002', 1, 'Нурлан Асанов']);
    assert.equal(sugg[`a:${acc3}`].kind, 'account');
    assert.ok(g1.suggestions.length <= 5);
    const a3 = await card(`a:${acc3}`);
    assert.deepEqual([a3.viewer.canMerge, a3.viewer.canDeleteGuestData], [true, false]);
    assert.ok(!a3.suggestions.some((s) => s.kind === 'account'), 'two accounts are never suggested');
    assert.deepEqual((await card(G(4))).suggestions.map((s) => s.key), [G(5)], '«ё» as «е», case and spaces');
    assert.deepEqual((await card(G(6))).suggestions, [], 'the deleted-client marker never matches');
    const byMaster = await card(G(1), masterP);
    assert.deepEqual([byMaster.merged, byMaster.suggestions, byMaster.viewer.canMerge, byMaster.viewer.canDeleteGuestData], [[], [], false, false]);
    assert.equal(byMaster.client.maskedPhone, undefined);
    console.log('PASS suggestions: same normalized name, no account pairs, no deleted markers; managers only');

    // ---------------------------------------------------------------- merge rules
    const n2 = await note(manager, G(2), 'Заметка второго номера до склейки');
    await assert.rejects(card(G(1), masterQ), /CLIENT_CARD_FORBIDDEN/, 'master Q has no booking with guest 1 yet');
    await assert.rejects(merge(G(2), G(1), masterP), /CLIENT_MERGE_FORBIDDEN/, 'masters never merge');
    await assert.rejects(merge(G(2), G(1), managerC), /CLIENT_MERGE_FORBIDDEN/, 'another business');
    await assert.rejects(merge(G(2), G(1), stranger), /CLIENT_MERGE_FORBIDDEN/);
    await assert.rejects(merge(G(1), G(1)), invalid('same_card'));
    await assert.rejects(merge(`a:${acc3}`, `a:${acc4}`), invalid('account_pair'));
    await assert.rejects(merge('p:+996709999999', G(1)), invalid('not_found'));
    await assert.rejects(merge(G(1), `a:${teamClient}`), invalid('not_found'), 'a team member is no client');
    await assert.rejects(merge('x', G(1)), /CLIENT_CARD_BAD_KEY/);
    const merged = await merge(G(2), G(1));
    assert.deepEqual(merged, { rootKey: G(1) });
    await assert.rejects(merge(G(2), G(3)), invalid('source_merged'));
    await assert.rejects(merge(G(3), G(2)), invalid('target_merged'));
    await assert.rejects(merge(G(1), `a:${acc3}`), invalid('source_has_children'));
    await assert.rejects(merge(G(1), G(2), managerC, bizC), invalid('not_found'), 'keys resolve within the business');
    console.log('PASS merge rules: every CLIENT_MERGE_INVALID reason, forbidden for masters and other businesses');

    // ---------------------------------------------------------------- one client everywhere
    let found = await list('Нурлан');
    assert.equal(found[G(2)], undefined, 'the merged guest is not listed');
    assert.deepEqual([found[G(1)].visits, found[G(1)].noShows, found[G(1)].kind], [2 + 1, 1, 'guest']);
    assert.ok((await list('701000002'))[G(1)], 'the merged phone finds the root');
    const root = await card(G(2));
    assert.equal(root.client.key, G(1), 'a merged key opens the root');
    assert.deepEqual(root.history.map((v) => v.bookingId).sort(), [B.g1a, B.g1b, B.g2a, B.g2b].sort());
    assert.deepEqual(root.merged.map((m) => [m.key, m.kind, m.maskedPhone, m.mergedByName]), [[G(2), 'guest', '+996 *** 0002', 'Менеджер Мира']]);
    assert.ok(root.notes.some((n) => n.id === n2.id), 'notes of the merged card show on the root');
    assert.ok(!root.suggestions.some((s) => s.key === G(2)), 'no suggestion of a card already merged');
    const afterNote = await note(manager, G(2), 'После склейки', 'p_pinned => true');
    assert.equal(await sql(`select c.phone_e164 from public.business_client_notes n join public.business_clients c on c.id = n.business_client_id
        where n.id = '${afterNote.id}'`), PH(1), 'a new note lands on the root');
    assert.deepEqual(pins(await pinned(manager, [B.g2a, B.g1a]))[B.g2a], ['После склейки'], 'a merged phone\'s booking shows the root\'s pins');
    const masterView = await card(G(1), masterQ);
    assert.equal(masterView.viewer.role, 'staff', 'master Q opens the root through the merged phone\'s booking');
    assert.deepEqual(Object.keys(pins(await pinned(masterQ, [B.g2a, B.g1a]))), [B.g2a]);
    const journal = await rpc(manager, `public.business_client_audit_page('${bizA}', '${G(1)}', 100)`);
    const merges = journal.items.filter((i) => i.action === 'card_merged');
    assert.deepEqual(merges.map((i) => [i.otherKind, i.otherMaskedPhone, i.actorName]).sort(),
        [['guest', '+996 *** 0001', 'Менеджер Мира'], ['guest', '+996 *** 0002', 'Менеджер Мира']]);
    assert.ok(!JSON.stringify(journal).includes('701000002'), 'no phone in clear in the journal');
    console.log('PASS merged: one list row, summed visits, merged key opens the root, notes/pins/master access through the merged phone, journal');

    // ---------------------------------------------------------------- unmerge
    await assert.rejects(unmerge(G(2), masterP), /CLIENT_MERGE_FORBIDDEN/);
    assert.deepEqual(await unmerge(G(2)), { ok: true, rootKey: G(1) });
    await assert.rejects(unmerge(G(2)), invalid('not_found'));
    const alone = await card(G(2));
    assert.equal(alone.client.key, G(2));
    assert.deepEqual(alone.notes.map((n) => n.id), [n2.id], 'the note written before the merge goes back with it');
    const rootAgain = await card(G(1));
    assert.ok(rootAgain.notes.some((n) => n.id === afterNote.id) && !rootAgain.notes.some((n) => n.id === n2.id), 'the later note stays on the root');
    assert.deepEqual(rootAgain.history.map((v) => v.bookingId).sort(), [B.g1a, B.g1b].sort());
    found = await list('Нурлан');
    assert.ok(found[G(2)] && found[G(1)].visits === 2);
    await assert.rejects(card(G(1), masterQ), /CLIENT_CARD_FORBIDDEN/, 'master Q loses the access with the unmerge');
    assert.equal((await rpc(manager, `public.business_client_audit_page('${bizA}', '${G(2)}', 100)`)).items.filter((i) => i.action === 'card_unmerged').length, 1);
    console.log('PASS unmerge: the source stands alone with its bookings and its pre-merge notes; later notes stay on the root');

    // ---------------------------------------------------------------- a guest into an account (turned around), account deletion
    const n3 = await note(manager, G(3), 'Заметка гостя три');
    assert.deepEqual(await merge(`a:${acc3}`, G(3)), { rootKey: `a:${acc3}` }, 'the guest always goes into the other card');
    const accCard = await card(G(3));
    assert.deepEqual([accCard.client.key, accCard.client.kind, accCard.viewer.canDeleteGuestData], [`a:${acc3}`, 'account', false]);
    assert.ok(accCard.notes.some((n) => n.id === n3.id));
    assert.equal((await list('Нурлан'))[`a:${acc3}`].visits, 2);
    await assert.rejects(erase(`a:${acc3}`, '0000'), /CLIENT_DELETE_NOT_GUEST/);
    await assert.rejects(erase(G(3), '0003'), /CLIENT_DELETE_NOT_GUEST/, 'a merged guest key resolves to the account');
    const n4 = await note(manager, `a:${acc3}`, 'Заметка аккаунта три');
    const cards3 = (await sql(`select string_agg(id::text, ',') from public.business_clients where client_id = '${acc3}' or phone_e164 = '${PH(3)}'`)).split(',');
    await sql(`insert into public.account_deletion_requests(user_id, scheduled_for) values ('${acc3}', now() - interval '1 day');`);
    assert.equal(await sql(`select public.finalize_due_account_deletions(10)`), '1');
    assert.equal(await count(`select count(*) from public.business_client_notes where id in ('${n3.id}', '${n4.id}')`), 0, 'notes of the merged guest go too');
    assert.equal(await sql(`select string_agg(format('%s|%s|%s', anonymized_at is not null, merged_into_id is null, phone_e164 is null), ',')
        from public.business_clients where id in ('${cards3.join("','")}')`), 't|t|t,t|t|t');
    console.log('PASS a guest merged into an account: account card, no guest deletion there; account deletion anonymises the merged guest card');

    // ---------------------------------------------------------------- the guest's data deletion
    await merge(G(2), G(1));
    const n5 = await note(manager, G(1), 'Перед удалением');
    const [openShift, closedShift] = [id(), id()];
    const [future2, gone] = [id(), id()];
    await sql(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at) values
            ('${future2}', '${bizA}', '${branchA}', '${haircut}', '${staffQ}', 'Нурлан', '${PH(2)}', 'confirmed', now() + interval '3 days', now() + interval '3 days 1 hour');
        create trigger staff_shift_items_lock_parent before insert or update or delete on public.staff_shift_items
            for each row execute function public.lock_shift_for_item_write();
        create trigger log_shift_items after insert or delete or update on public.staff_shift_items
            for each row execute function public.log_shift_items_trigger();
        create trigger staff_shifts_revision_before_update before update on public.staff_shifts
            for each row execute function public.bump_shift_ledger_revision();
        insert into public.staff_shifts(id, status, ledger_revision, biz_id, staff_id, shift_date) values
            ('${openShift}', 'open', 5, '${bizA}', '${staffQ}', (now() - interval '8 days')::date),
            ('${closedShift}', 'open', 9, '${bizA}', '${staffP}', (now() - interval '20 days')::date);
        insert into public.staff_shift_items(id, booking_id, service_amount, payment_method, shift_id, client_name) values
            ('${gone}', '${B.g1a}', 1200, 'cash', '${closedShift}', 'Нурлан');
        alter table public.staff_shift_items disable trigger staff_shift_items_lock_parent;
        -- a line of a booking cancelled after it was entered: an ordinary write of it is refused (SHIFT_BOOKING_CANCELLED)
        insert into public.staff_shift_items(booking_id, service_amount, payment_method, shift_id, client_name) values
            ('${B.g2a}', 800, 'cash', '${openShift}', 'Нурлан А.');
        alter table public.staff_shift_items enable trigger staff_shift_items_lock_parent;
        update public.bookings set status = 'cancelled' where id = '${B.g2a}';
        update public.staff_shifts set status = 'closed' where id = '${closedShift}';
        insert into public.booking_notification_outbox(id, booking_id, status, completed_at) values
            (gen_random_uuid(), '${B.g1b}', 'pending', null), (gen_random_uuid(), '${B.g2a}', 'sent', now() - interval '1 day');
        insert into public.booking_notification_deliveries(event_id, delivery_key, payload)
            select o.id, 'whatsapp:' || o.status, jsonb_build_object('to', '${PH(1)}', 'text', 'Нурлан') from public.booking_notification_outbox o;
        insert into public.booking_notification_outbox(booking_id, status, lease_token, lease_until) values ('${B.g1a}', 'processing', gen_random_uuid(), now() + interval '2 minutes');
        insert into public.review_request_tokens values (repeat('a', 64), '${B.g1b}');
        insert into public.return_reminder_tokens values (repeat('b', 64), '${B.g1b}'), (repeat('c', 64), '${B.c1}');
        insert into public.reviews(booking_id, client_id, guest_phone, rating, comment) values
            ('${B.g1b}', null, '${PH(1)}', 5, 'Отлично'), ('${B.g2a}', null, '${PH(2)}', 4, null);
        insert into public.walk_in_queue_entries(biz_id, booking_id, client_phone_e164) values
            ('${bizA}', '${B.g1b}', '${PH(1)}'), ('${bizA}', '${B.g2a}', '${PH(2)}'), ('${bizC}', '${B.c1}', '${PH(1)}');`);
    await assert.rejects(sql(`update public.staff_shift_items set client_name = 'x' where booking_id = '${B.g1a}'`), /SHIFT_CLOSED/, 'a closed shift refuses item writes');
    await assert.rejects(sql(`update public.staff_shift_items set note = 'x' where booking_id = '${B.g2a}'`), /SHIFT_BOOKING_CANCELLED/, 'a cancelled booking\'s line refuses ordinary writes');
    await assert.rejects(sql(`select set_config('kezek.client_data_erasure', '${bizA}', false);
        update public.staff_shift_items set client_name = 'Удалённый пользователь', service_amount = 0 where booking_id = '${B.g1a}'`), /SHIFT_CLOSED/,
        'the flag lets only the name blanking through, nothing else');
    await assert.rejects(sql(`select set_config('kezek.client_data_erasure', '${bizC}', false);
        update public.staff_shift_items set client_name = 'Удалённый пользователь' where booking_id = '${B.g1a}'`), /SHIFT_CLOSED/,
        'the flag of another business does not open this one\'s closed shift');
    const logsBefore = await count(`select count(*) from public.staff_finance_operation_logs`);
    await assert.rejects(erase(G(1), '0001', masterP), /CLIENT_CARD_FORBIDDEN/);
    await assert.rejects(erase(G(1), '1234'), /CLIENT_DELETE_CONFIRM_MISMATCH/);
    await assert.rejects(erase(G(1), '01'), /CLIENT_DELETE_CONFIRM_MISMATCH/);
    await assert.rejects(erase(G(2), '0002'), /CLIENT_DELETE_CONFIRM_MISMATCH/, 'the root phone confirms, not the merged one');
    const notesBefore = await count(`select count(*) from public.business_client_notes n join public.business_clients c on c.id = n.business_client_id
        where c.phone_e164 in ('${PH(1)}', '${PH(2)}') and n.deleted_at is null`);
    await assert.rejects(erase(G(1), '0001'), /CLIENT_DELETE_HAS_UPCOMING/, 'a visit ahead (on the merged phone) blocks the deletion');
    assert.equal(await count(`select count(*) from public.bookings where id in ('${B.g1a}', '${B.g2a}') and client_phone is not null`), 2, 'nothing was changed');
    await sql(`update public.bookings set status = 'cancelled' where id = '${future2}';
        update public.bookings set client_note = 'Пожелание к визиту' where id in ('${B.g1a}', '${B.g2a}', '${B.c1}');`);
    const revisions = () => sql(`select string_agg(ledger_revision::text, ',' order by status desc) from public.staff_shifts where id in ('${openShift}', '${closedShift}')`);
    const [openRev, closedRev] = (await revisions()).split(',').map(Number);
    const erased = await erase(G(1), '0001');
    assert.deepEqual(erased, { bookings: 5, reviews: 2, queue: 2, notes: notesBefore }, 'the cancelled future booking is erased too');
    assert.ok(notesBefore >= 3, 'n2, afterNote and n5');
    assert.equal(await sql(`select string_agg(format('%s|%s|%s', client_name, client_phone is null, client_email is null), ',' order by id)
        from public.bookings where id in ('${B.g1a}', '${B.g1b}', '${B.g2a}', '${B.g2b}')`),
        Array(4).fill('Удалённый пользователь|t|t').join(','));
    assert.equal(await sql(`select string_agg(id::text, ',') from public.bookings where client_note is not null and id in ('${B.g1a}', '${B.g2a}', '${B.c1}')`), B.c1, 'the wishes of the erased guest go, another business keeps its own');
    assert.equal(await sql(`select string_agg(format('%s|%s|%s', guest_phone is null, rating, coalesce(comment, '-')), ',' order by rating)
        from public.reviews where booking_id in ('${B.g1b}', '${B.g2a}')`), 't|4|-,t|5|Отлично', 'rating and comment stay');
    assert.equal(await count(`select count(*) from public.walk_in_queue_entries where biz_id = '${bizA}' and client_phone_e164 is not null`), 0);
    assert.equal(await count(`select count(*) from public.walk_in_queue_entries where biz_id = '${bizC}' and client_phone_e164 = '${PH(1)}'`), 1, 'another business keeps its ticket');
    assert.equal(await sql(`select string_agg(format('%s|%s', client_name, service_amount), ',' order by service_amount)
        from public.staff_shift_items where booking_id in ('${B.g1a}', '${B.g2a}')`), 'Удалённый пользователь|800,Удалённый пользователь|1200', 'money stays, the name goes');
    assert.equal(await revisions(), `${openRev + 1},${closedRev}`,
        'the open shift\'s ledger revision moves, the closed one\'s does not');
    assert.equal(await sql(`select string_agg(tgenabled::text, '' order by tgname) from pg_trigger where tgname in ('staff_shift_items_lock_parent', 'log_shift_items')`), 'OO', 'no trigger was switched off');
    assert.equal(await sql(`select current_setting('kezek.client_data_erasure', true) is null or current_setting('kezek.client_data_erasure', true) = ''`), 't');
    const erasureLogs = await sql(`select string_agg(format('%s|%s|%s', operation_type, metadata->>'client_data_erased', l.before_data ? 'client_name'), ',')
        from public.staff_finance_operation_logs l where l.created_at >= now() - interval '1 minute' and metadata ? 'client_data_erased'`);
    assert.equal(erasureLogs, 'item_update|true|f,item_update|true|f', 'both lines logged, without the old name');
    assert.equal(await count(`select count(*) from public.staff_finance_operation_logs`) - logsBefore, 2);
    assert.ok(!(await sql(`select coalesce(string_agg(l.message || l.metadata::text || coalesce(l.before_data::text, '') || coalesce(l.after_data::text, ''), ' '), '') from public.staff_finance_operation_logs l where metadata ? 'client_data_erased'`)).includes('Нурлан'));
    assert.equal(await sql(`select string_agg(format('%s|%s|%s|%s', status, payloads_pruned_at is not null, coalesce(last_error_code, '-'), (select count(*) from public.booking_notification_deliveries d where d.event_id = o.id)), ',' order by status)
        from public.booking_notification_outbox o`), 'obsolete|t|client_data_deleted|0,processing|f|-|0,sent|t|-|0',
        'unsent payloads pruned, the queued event obsolete, a sent one keeps its status; a live lease is left to its worker');
    assert.equal(await sql(`select (select count(*) from public.review_request_tokens) || '|' || (select string_agg(booking_id::text, ',') from public.return_reminder_tokens)`), `0|${B.c1}`,
        'review and return links of those bookings go; another business keeps its link');
    assert.equal(await count(`select count(*) from public.business_client_notes where id in ('${n2.id}', '${afterNote.id}', '${n5.id}')`), 0);
    assert.equal(await count(`select count(*) from public.business_clients where biz_id = '${bizA}' and phone_e164 in ('${PH(1)}', '${PH(2)}')`), 0, 'cards anonymised');
    const deletedRows = await sql(`select string_agg(format('%s|%s|%s|%s', action, before_body is null, after_body is null, other_masked_phone is null), ',')
        from public.business_client_audit where action = 'guest_data_deleted'`);
    assert.equal(deletedRows, 'guest_data_deleted|t|t|t', 'one journal row, no texts, no phone');
    assert.equal(await count(`select count(*) from public.business_client_audit a join public.business_clients c on c.id = a.business_client_id
        where c.biz_id = '${bizA}' and c.anonymized_at is not null and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null)`), 0);
    await assert.rejects(card(G(1)), /CLIENT_CARD_NOT_FOUND/);
    assert.deepEqual(await erase(G(1), '0001'), { bookings: 0, reviews: 0, queue: 0, notes: 0 }, 'repeating it is harmless');
    assert.equal(await sql(`select client_name || '|' || client_phone from public.bookings where id = '${B.c1}'`), `Нурлан Асанов|${PH(1)}`, 'business C keeps its booking');
    console.log('PASS guest data deletion: bookings, reviews (rating kept), queue, shift line names (closed shift too), notes, cards; idempotent; other business untouched');

    // ---------------------------------------------------------------- the 7-year job with merged cards
    await merge(G(8), G(9));
    await merge(G(11), G(10));
    await note(manager, G(9), 'Корень семь');
    assert.equal(await sql(`select public.anonymize_old_bookings_pii(2555) >= 0`), 't');
    assert.equal(await sql(`select format('%s|%s', anonymized_at is not null, merged_into_id is null) from public.business_clients c
        where c.biz_id = '${bizA}' and c.anonymized_at is not null and exists (select 1 from public.business_client_audit a
          where a.business_client_id = c.id and a.action = 'card_merged' and a.other_masked_phone is null and a.other_kind = 'guest')
        order by c.anonymized_at desc limit 1`), 't|t', 'the merged card without bookings is unmerged and anonymised');
    assert.equal((await card(G(9))).merged.length, 0, 'the root stands alone');
    const root10 = await card(G(10));
    assert.deepEqual([root10.client.key, root10.merged.map((m) => m.key)], [G(10), [G(11)]], 'a root whose own bookings aged out stays while a merged card has some');
    console.log('PASS 7-year job: merged cards without bookings are unmerged and anonymised; a root with live merged bookings stays');

    // ---------------------------------------------------------------- the list at 4k clients / 20k bookings with merges
    const elapsed = Number(await sql(`${as('authenticated', manager)}
        do $$ declare t timestamptz := clock_timestamp(); begin perform public.business_clients_page('${bizA}'); perform set_config('test.ms', (extract(epoch from clock_timestamp() - t) * 1000)::int::text, false); end $$;
        select current_setting('test.ms');`));
    assert.ok(elapsed < 1500, `the list took ${elapsed} ms`);
    const cardStarted = Number(await sql(`${as('authenticated', manager)}
        do $$ declare t timestamptz := clock_timestamp(); begin perform public.business_client_card('${bizA}', '${G(10)}'); perform set_config('test.ms', (extract(epoch from clock_timestamp() - t) * 1000)::int::text, false); end $$;
        select current_setting('test.ms');`));
    assert.ok(cardStarted < 1500, `the card took ${cardStarted} ms`);
    console.log(`PASS timing at 4k clients / 20k bookings: list ${elapsed} ms, card with suggestions ${cardStarted} ms`);
}


// ------------------------------------------------------------------------------------------------ import
// 20261231580000: the owner's client list from a file. A separate business with a guest, an account client and a master.
async function clientImport({ sql, as, R }) {
    const lit = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
    const [bizD, branchD, ownerD, masterD, staffD, accD, strangerAcc, guestBooking, accBooking] = Array.from({ length: 9 }, id);
    const rpc = async (who, call) => JSON.parse(await sql(`${as('authenticated', who)} select ${call}::text`));
    const load = (rows, apply = true, who = ownerD) => rpc(who, `public.business_clients_import('${bizD}', ${lit(JSON.stringify(rows))}::jsonb, ${apply})`);
    const list = async (args = '') => rpc(ownerD, `public.business_clients_page('${bizD}'${args ? `, ${args}` : ''})`);
    const card = (key, who = ownerD) => rpc(who, `public.business_client_card('${bizD}', '${key}')`);
    const stored = (phone) => sql(`select coalesce(imported_name, '-') || '|' || (imported_at is not null) from public.business_clients where biz_id = '${bizD}' and phone_e164 = '${phone}'`);
    const day = (n) => `date_trunc('day', now()) + interval '${n} days' + interval '10 hours'`;
    await sql(`insert into public.businesses values ('${bizD}', '${ownerD}', 'Asia/Bishkek');
        insert into public.branches values ('${branchD}', '${bizD}', 'D');
        insert into public.staff values ('${staffD}', '${bizD}', 'Мастер Дэ', '${masterD}', '0702 000 009', true);
        insert into public.user_roles values ('${masterD}', '${R.staff}', '${bizD}');
        insert into auth.users(id, phone, phone_confirmed_at) values ('${accD}', '996702000002', now()), ('${strangerAcc}', '996702000008', now());
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at) values
            ('${guestBooking}', '${bizD}', '${branchD}', '${haircut}', '${staffD}', null, 'Гость Записи', '0702 000 001', 'paid', ${day(-3)}, ${day(-3)}),
            ('${accBooking}', '${bizD}', '${branchD}', '${haircut}', '${staffD}', '${accD}', 'Аккаунт', null, 'paid', ${day(-2)}, ${day(-2)});`);

    const file = [
        { name: 'Другое имя', phone: '+996702000001' }, { name: 'Аккаунт в файле', phone: '0702000002' }, { name: 'Мастер', phone: '0702000009' },
        { name: '', phone: '0702 000 003' }, { name: '  Айпери \n Т. ', phone: '996702000003' }, { name: null, phone: '702000004' },
        { name: 'Без номера', phone: 'нет' }, { name: 'Чужой аккаунт', phone: '+996702000008' },
    ];
    const expected = { total: 8, added: 3, existing: 2, duplicates: 1, invalid: 1, team: 1 };
    assert.deepEqual(await load(file, false), expected, 'the preview counts');
    assert.equal(await sql(`select count(*) from public.business_clients where biz_id = '${bizD}'`), '0', 'and writes nothing');
    assert.deepEqual(await load(file), expected);
    assert.deepEqual(await load(file), { ...expected, added: 0, existing: 5 }, 'the same file twice adds nothing');
    console.log('PASS import: counts of new, known, repeated, wrong and team phones; the preview writes nothing; idempotent');

    const all = await list();
    assert.equal(all.total, 5);
    const byKey = Object.fromEntries(all.items.map((i) => [i.key, i]));
    assert.deepEqual([byKey['p:+996702000003'].name, byKey['p:+996702000003'].kind, byKey['p:+996702000003'].visits, byKey['p:+996702000003'].firstVisitAt], ['Айпери Т.', 'guest', 0, null]);
    assert.equal(byKey['p:+996702000001'].name, 'Гость Записи', 'a booking name is not replaced');
    assert.equal(byKey['p:+996702000004'].name, null);
    assert.equal(byKey['p:+996702000008'].kind, 'guest', 'an account that is not a client here stays unknown');
    assert.deepEqual((await list(`p_search => 'айпери'`)).items.map((i) => i.key), ['p:+996702000003']);
    assert.deepEqual((await list(`p_search => '0702 000 003'`)).items.map((i) => i.key), ['p:+996702000003']);
    const opened = await card('p:+996702000003');
    assert.deepEqual([opened.client.name, opened.client.phone, opened.summary.visits, opened.historyTotal, opened.viewer.canDeleteGuestData], ['Айпери Т.', '+996702000003', 0, 0, true]);
    await assert.rejects(card('p:+996702000003', masterD), /CLIENT_CARD_FORBIDDEN/);
    await assert.rejects(card('p:+996702000077'), /CLIENT_CARD_NOT_FOUND/);
    console.log('PASS import: loaded clients are in the list, the search and the card; masters do not get them');

    for (const who of [masterD, stranger, managerB]) await assert.rejects(load(file, false, who), /CLIENT_CARD_FORBIDDEN/);
    await assert.rejects(sql(`${as('anon')} select public.business_clients_import('${bizD}', '[]'::jsonb)`), /permission denied/);
    for (const bad of ['[]', '{}', 'null', JSON.stringify(Array.from({ length: 3001 }, () => ({ phone: '1' })))]) {
        await assert.rejects(sql(`${as('authenticated', ownerD)} select public.business_clients_import('${bizD}', '${bad}'::jsonb)`), /CLIENT_IMPORT_BAD_ROWS/);
    }
    console.log('PASS import: owner only, 1..3000 rows');

    // the same person under a second number: suggested by name and merged; the merged card is not listed or loaded again
    await load([{ name: 'айпери т.', phone: '0702000005' }]);
    assert.deepEqual((await card('p:+996702000003')).suggestions.map((s) => [s.key, s.name]), [['p:+996702000005', 'айпери т.']]);
    await rpc(ownerD, `public.business_client_merge('${bizD}', 'p:+996702000005', 'p:+996702000003')`);
    assert.equal((await list()).total, 5);
    assert.equal((await load([{ name: 'айпери т.', phone: '0702000005' }])).added, 0);
    assert.equal((await card('p:+996702000005')).client.key, 'p:+996702000003');

    // first booking: one row with the visit; the account's first booking takes the loaded card over
    await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at)
        values ('${bizD}', '${branchD}', '${haircut}', '${staffD}', 'Айпери', '0702000003', 'paid', ${day(-1)}, ${day(-1)});
        insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, status, start_at, end_at)
        values ('${bizD}', '${branchD}', '${haircut}', '${staffD}', '${strangerAcc}', 'paid', ${day(-1)}, ${day(-1)});`);
    const later = Object.fromEntries((await list()).items.map((i) => [i.key, i]));
    assert.equal(Object.keys(later).length, 5);
    assert.deepEqual([later['p:+996702000003'].name, later['p:+996702000003'].visits], ['Айпери', 1]);
    assert.equal(later['p:+996702000008'], undefined);
    assert.equal(later[`a:${strangerAcc}`].visits, 1);
    console.log('PASS import: suggestions, merge, the first booking of a guest and of an account');

    // erasure: the owner's button clears the loaded name and the merged card; the retention job clears seven-year-old loads
    await rpc(ownerD, `public.business_client_delete_guest_data('${bizD}', 'p:+996702000003', '0003')`);
    assert.equal(await sql(`select count(*) from public.business_clients where biz_id = '${bizD}' and anonymized_at is not null and (imported_name is not null or imported_at is not null or phone_e164 is not null)`), '0');
    assert.equal(await sql(`select count(*) from public.business_clients where biz_id = '${bizD}' and imported_name ilike 'айпери%'`), '0');
    await rpc(ownerD, `public.business_client_delete_guest_data('${bizD}', 'p:+996702000004', '0004')`);
    assert.equal((await list(`p_search => '702000004'`)).total, 0, 'a loaded guest without bookings is erased too');
    await load([{ name: 'Старая загрузка', phone: '0702000006' }, { name: 'Новая загрузка', phone: '0702000007' }]);
    await sql(`update public.business_clients set imported_at = now() - interval '2600 days' where biz_id = '${bizD}' and phone_e164 = '+996702000006';
        update public.bookings set start_at = now() - interval '3000 days', end_at = now() - interval '2999 days' where id = '${guestBooking}';
        select public.anonymize_old_bookings_pii(2555);`);
    assert.equal(await stored('+996702000006'), '');
    assert.equal(await stored('+996702000007'), 'Новая загрузка|true');
    console.log('PASS import: erased by the owner, and by the retention job seven years after the load');

    const big = Array.from({ length: 3000 }, (_, n) => ({ name: `Клиент ${n}`, phone: `+99677${String(n).padStart(7, '0')}` }));
    const started = Date.now();
    assert.equal((await load(big)).added, 3000);
    const loadMs = Date.now() - started;
    assert.equal((await list(`p_limit => 100`)).items.length, 100);
    assert.ok(loadMs < 8000, `3000 rows took ${loadMs} ms`);
    await sql(`insert into public.business_clients(biz_id, phone_e164, imported_at) select '${bizD}', '+99678' || lpad(n::text, 7, '0'), now() from generate_series(1, 17000) n`);
    await assert.rejects(load([{ name: 'Лишний', phone: '+996790000001' }]), /CLIENT_IMPORT_LIMIT/);
    console.log(`PASS import: 3000 rows in ${loadMs} ms, at most 20000 loaded cards`);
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
            create table public.profiles(id uuid primary key, full_name text, phone text, telegram_id bigint);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text, is_active boolean default true);
            create table public.services(id uuid primary key, biz_id uuid, name_ru text not null, name_ky text, name_en text);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null,
                service_id uuid not null, staff_id uuid not null, client_id uuid, client_name text, client_phone text, client_email text,
                status public.booking_status not null, start_at timestamptz not null, end_at timestamptz not null, source text default 'web');
            create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null,
                service_id uuid not null, duration_min integer not null default 30, order_index integer default 0 not null);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), booking_id uuid,
                service_amount numeric not null default 0, discount_amount numeric not null default 0, package_amount numeric not null default 0,
                tip_amount numeric not null default 0, consumables_amount numeric not null default 0, payment_method text not null default 'cash',
                note text, created_at timestamptz default now(), shift_id uuid, client_name text, service_name text);
            create table public.staff_shifts(id uuid primary key, status text not null default 'open', ledger_revision bigint not null default 0,
                biz_id uuid, staff_id uuid, shift_date date);
            create table public.staff_finance_operation_logs(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null,
                shift_id uuid, shift_date date, operation_type text not null, log_level text not null default 'info', message text not null,
                metadata jsonb, before_data jsonb, after_data jsonb, error_message text, error_stack text, ip_address inet, user_agent text,
                created_at timestamptz not null default now());
            create table public.booking_notification_outbox(id uuid primary key default gen_random_uuid(), booking_id uuid not null,
                status text not null default 'pending', lease_token uuid, lease_until timestamptz, completed_at timestamptz,
                last_error_code text, payloads_pruned_at timestamptz);
            create table public.booking_notification_deliveries(event_id uuid not null references public.booking_notification_outbox(id) on delete cascade,
                delivery_key text not null, payload jsonb not null, primary key (event_id, delivery_key));
            create table public.review_request_tokens(token_hash text primary key, booking_id uuid not null);
            create table public.return_reminder_tokens(token_hash text primary key, booking_id uuid not null);
            create table public.weekly_digests(biz_id uuid, data jsonb not null default '{}', updated_at timestamptz);
            create table public.walk_in_queue_entries(id uuid primary key default gen_random_uuid(), biz_id uuid not null, booking_id uuid,
                client_phone_e164 text check (client_phone_e164 is null or client_phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'), client_id uuid);
            create table public.visit_package_plans(id uuid primary key, biz_id uuid, name_ru text, name_ky text, name_en text, visit_count integer);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid,
                remaining_visits integer, visits_total integer, valid_until date, sale_price numeric, refund_amount numeric,
                cancelled_at timestamptz, plan_name_ru text, plan_name_ky text, plan_name_en text, client_name text,
                purchased_at timestamptz default now());
            create table public.client_visit_package_uses(id uuid primary key default gen_random_uuid(), booking_id uuid, reverted_at timestamptz);
            create table public.reviews(id uuid primary key default gen_random_uuid(), booking_id uuid, client_id uuid, rating smallint, created_at timestamptz default now(),
                comment text, guest_phone text,
                constraint reviews_author_check check (client_id is not null or (guest_phone is not null and guest_phone ~ '^\\+[1-9][0-9]{7,14}$')));
            create table public.account_deletion_requests(user_id uuid primary key, status text not null default 'pending',
                scheduled_for timestamptz not null default now(), completed_at timestamptz, updated_at timestamptz);
            create table public.user_current_business(user_id uuid primary key, biz_id uuid);
            create table public.booking_guest_telegram(booking_id uuid primary key, chat_id bigint);
            create table public.telegram_auth_audit_log(user_id uuid, telegram_id bigint);
            create table public.business_registration_applications(applicant_user_id uuid, contact_name text not null, phone text not null, email text, comment text,
                directory_links jsonb not null default '{}', review_note text);
            create table public.application_moderation_actions(target_user_id uuid, reason text);
            create table public.promotion_use_reverts(client_id uuid);
            create table public.user_lifecycle_commands(user_id uuid primary key, completed boolean not null default false);
            grant select on all tables in schema public to anon, authenticated;`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'public.finance_business_timezone(uuid)',
            'public.log_finance_operation(uuid,uuid,text,text,text,uuid,date,jsonb,jsonb,jsonb,text,text,inet,text)',
            'public.bump_shift_ledger_revision()',
            // redefined by 20261228105900 (create or replace keeps this ACL, as in production)
            'public.lock_shift_for_item_write()',
            'public.log_shift_items_trigger()',
        ].map(liveFunctionSql).join('\n'));
        // The rights of the shift writer are the finance suites' subject: here every caller passes.
        await sql(`create function public.assert_finance_access(p_biz_id uuid, p_staff_id uuid default null, p_actor_id uuid default null)
            returns void language plpgsql stable security definer set search_path to 'pg_catalog', 'public' as $$ begin null; end $$;
            revoke all on function public.assert_finance_access(uuid, uuid, uuid) from public, anon, authenticated;
            grant execute on function public.assert_finance_access(uuid, uuid, uuid) to service_role;`);
        await sql(read('20261228090000_business_client_card.sql'));
        await sql(read('20261228100000_business_client_notes.sql'));
        await sql(read('20261228105900_client_erasure_shift_triggers.sql'));
        await sql(read('20261228110000_business_client_merge.sql'));
        // 20261231330000: the team rules without the retired role manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
        // 20261231580000: the owner's client list from a file.
        await sql(read('20261231580000_business_clients_import.sql'));
        // 20261231660000: the guard of a shift's lines, with the correction of a status.
        await applyStatusCorrection(sql);
        // 20261231700000: a place in the live queue that somebody left is not a cancelled booking.
        await applyMigrationFunctionsWhereExist(sql, '20261231700000_queue_places_are_not_cancellations.sql');
        // The two retention functions it redefines exist here first: give them their production ACL (20261110132000).
        await sql(`revoke all on function public.anonymize_old_bookings_pii(integer), public.finalize_due_account_deletions(integer) from public, anon, authenticated;
            grant execute on function public.anonymize_old_bookings_pii(integer), public.finalize_due_account_deletions(integer) to service_role;`);
        // 20261231160000 and 20261231200000: retention also erases typed reasons of cancellations and of masters' requests;
        // the two tables are the subject of test-booking-events-db.mjs, so only the columns the job writes are here.
        await sql('create table public.booking_events (booking_id uuid, reason_text text); create table public.booking_cancel_requests (booking_id uuid, reason_text text);');
        // 20261231760000: the client's wish on a booking leaves with the client's other data.
        await installClientNote(sql);
        // 20261231890000: the periods of personal data, and one list of what goes with an account.
        await sql(['private.forget_account(uuid)', 'public.finalize_due_account_deletions(integer)', 'public.business_client_delete_guest_data(uuid,text,text)',
            'public.log_shift_items_trigger()', 'public.anonymize_old_bookings_pii(integer)'].map(liveFunctionSql).join('\n'));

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
        // The managers are co-owners (the role owner): the roles admin and manager are retired (20261231510000, 20261231330100; A11).
        await sql(`insert into public.roles values ('${R.admin}', 'owner', 'business'),
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.businesses values ('${bizA}', '${owner}', 'Asia/Bishkek'), ('${bizB}', '${managerB}', null);
            insert into public.branches values ('${branchA}', '${bizA}', 'Центр'), ('${branchB}', '${bizB}', 'B');
            insert into public.user_roles values ('${admin}', '${R.admin}', '${bizA}'), ('${manager}', '${R.admin}', '${bizA}'),
                ('${master}', '${R.staff}', '${bizA}'), ('${teamClient}', '${R.staff}', '${bizA}'),
                ('${managerB}', '${R.admin}', '${bizB}'), ('${stranger}', '${R.client}', '${bizA}');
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
        await stepThree({ sql, as, page, R });
        await clientImport({ sql, as, R });

        await assertLiveFunctions(sql, { suite: 'test-business-client-card-isolated.cjs', stubs: {
            'public.assert_finance_access(uuid,uuid,uuid)': { reason: 'finance rights are covered by the finance suites; the shift line triggers only need it to pass', skip: ['body'] },
        } });
        console.log(`business client card: ok (20k bookings / 4k clients: search + list ${elapsed} ms incl. docker exec)`);
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
