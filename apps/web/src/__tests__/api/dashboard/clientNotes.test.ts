/**
 * Client card step 2 routes: notes create/update/delete, the «Важно» pins of a page of bookings and the journal.
 * Who may do what (master's own clients and notes, managers any, the journal for managers only, conflicts, the
 * account deletion cleanup) lives in SQL and is covered by scripts/test-business-client-card-isolated.cjs; here:
 * validation, the caller's own session reaching the RPC, the CLIENT_* code in `code` and `details.code`, 409 for a
 * conflict, no database text in answers and no note text in logs.
 */
import { POST as postAudit } from '@/app/api/dashboard/clients/audit/route';
import { POST as postCreate } from '@/app/api/dashboard/clients/notes/create/route';
import { POST as postDelete } from '@/app/api/dashboard/clients/notes/delete/route';
import { POST as postUpdate } from '@/app/api/dashboard/clients/notes/update/route';
import { POST as postPinned } from '@/app/api/dashboard/clients/pinned/route';
import { logError } from '@/lib/log';
import { __resetRateLimitMemoryForTests } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';

import { createMockRequest } from '../testHelpers';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => ({ from: jest.fn() })) }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { headers } = jest.requireMock('next/headers');

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const USER = '123e4567-e89b-42d3-a456-426614174001';
const NOTE = '123e4567-e89b-42d3-a456-426614174002';
const BOOKING = '123e4567-e89b-42d3-a456-426614174003';
const KEY = `a:${USER}`;
const SECRET = 'Формула 6/0 секретная';
const rpc = jest.fn();

const call = (handler: (req: Request) => Promise<Response>, path: string) => (body: unknown) =>
    handler(createMockRequest(`http://localhost/api/dashboard/clients/${path}`, { method: 'POST', body }));
const create = call(postCreate as never, 'notes/create');
const update = call(postUpdate as never, 'notes/update');
const remove = call(postDelete as never, 'notes/delete');
const pinned = call(postPinned as never, 'pinned');
const audit = call(postAudit as never, 'audit');

const note = { id: NOTE, body: SECRET, pinned: true, bookingId: null, createdAt: '2026-12-01T10:00:00.123456+00:00', updatedAt: '2026-12-01T10:00:00.123456+00:00', edited: false, author: { name: 'Мира', isMe: true }, canEdit: true, canDelete: true };

describe('client notes routes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        __resetRateLimitMemoryForTests();
        headers.mockResolvedValue(new Headers());
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue({ supabase: { rpc }, user: { id: USER }, authSource: 'bearer' });
        rpc.mockResolvedValue({ data: { note }, error: null });
    });

    test('create trims the text and calls the RPC with the caller\'s session; never cached', async () => {
        const res = await create({ bizId: BIZ, key: KEY, body: `  ${SECRET}  `, pinned: true, bookingId: BOOKING });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, note });
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).toHaveBeenCalledWith('business_client_note_create', { p_biz_id: BIZ, p_key: KEY, p_body: SECRET, p_pinned: true, p_booking_id: BOOKING });
    });

    test('create defaults: not pinned, no visit', async () => {
        await create({ bizId: BIZ, key: 'p:+996555123456', body: 'x' });
        expect(rpc).toHaveBeenCalledWith('business_client_note_create', { p_biz_id: BIZ, p_key: 'p:+996555123456', p_body: 'x', p_pinned: false, p_booking_id: null });
    });

    test.each([
        ['an empty text', { bizId: BIZ, key: KEY, body: '   ' }],
        ['1001 characters', { bizId: BIZ, key: KEY, body: 'я'.repeat(1001) }],
    ])('create refuses %s with 400 CLIENT_NOTE_BAD_BODY before the database', async (_label, body) => {
        const res = await create(body);
        const json = await res.json();
        expect(res.status).toBe(400);
        expect(json.code).toBe('CLIENT_NOTE_BAD_BODY');
        expect(json.details).toEqual({ code: 'CLIENT_NOTE_BAD_BODY' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('1000 characters after trimming are fine', async () => {
        expect((await create({ bizId: BIZ, key: KEY, body: ` ${'я'.repeat(1000)} ` })).status).toBe(200);
    });

    test.each([
        ['a bad key', { bizId: BIZ, key: 'p:0555', body: 'x' }],
        ['a bad booking id', { bizId: BIZ, key: KEY, body: 'x', bookingId: 'b-1' }],
        ['an unknown field', { bizId: BIZ, key: KEY, body: 'x', authorId: USER }],
    ])('create refuses %s with 400', async (_label, body) => {
        expect((await create(body)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('update passes expectedUpdatedAt exactly as received (microseconds kept)', async () => {
        const res = await update({ bizId: BIZ, noteId: NOTE, body: 'Новый', pinned: false, expectedUpdatedAt: '2026-12-01T10:00:00.123456+00:00' });
        expect(res.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('business_client_note_update', {
            p_biz_id: BIZ, p_note_id: NOTE, p_body: 'Новый', p_pinned: false, p_expected_updated_at: '2026-12-01T10:00:00.123456+00:00',
        });
    });

    test.each([
        ['no version', { bizId: BIZ, noteId: NOTE, body: 'x', pinned: false }],
        ['a version that is not a timestamp', { bizId: BIZ, noteId: NOTE, body: 'x', pinned: false, expectedUpdatedAt: 'yesterday' }],
        ['no pinned flag', { bizId: BIZ, noteId: NOTE, body: 'x', expectedUpdatedAt: '2026-12-01T10:00:00Z' }],
    ])('update refuses %s with 400', async (_label, body) => {
        expect((await update(body)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['CLIENT_NOTE_CONFLICT', 'P0001', 409, 'conflict'],
        ['CLIENT_NOTE_FORBIDDEN', '42501', 403, 'forbidden'],
        ['CLIENT_NOTE_NOT_FOUND', 'P0002', 404, 'not_found'],
        ['CLIENT_NOTE_BAD_BOOKING', '22023', 400, 'validation'],
        ['CLIENT_CARD_FORBIDDEN', '42501', 403, 'forbidden'],
    ])('%s answers %s with the code in `code` and `details.code`', async (code, sqlState, status, error) => {
        rpc.mockResolvedValue({ data: null, error: { code: sqlState, message: code } });
        const res = await update({ bizId: BIZ, noteId: NOTE, body: SECRET, pinned: true, expectedUpdatedAt: '2026-12-01T10:00:00Z' });
        const json = await res.json();
        expect(res.status).toBe(status);
        expect(json).toEqual(expect.objectContaining({ ok: false, error, code, details: { code } }));
        expect(typeof json.message).toBe('string');
        expect(logError).not.toHaveBeenCalled();
    });

    test('the conflict message follows the request language', async () => {
        headers.mockResolvedValue(new Headers({ 'x-kezek-locale': 'en' }));
        rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'CLIENT_NOTE_CONFLICT' } });
        const json = await (await update({ bizId: BIZ, noteId: NOTE, body: 'x', pinned: false, expectedUpdatedAt: '2026-12-01T10:00:00Z' })).json();
        expect(json.code).toBe('CLIENT_NOTE_CONFLICT');
        expect(json.message).not.toMatch(/[А-Яа-яЁё]/);
    });

    test('an unexpected database failure is a 500 without database text, and the log has no note text', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '23514', message: `new row violates check: (${SECRET}) on db-host-7` } });
        const res = await create({ bizId: BIZ, key: KEY, body: SECRET });
        const text = await res.text();
        expect(res.status).toBe(500);
        expect(text).not.toContain('db-host-7');
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('"code"');
        expect(logError).toHaveBeenCalled();
        expect(JSON.stringify((logError as jest.Mock).mock.calls)).not.toContain(SECRET);
        expect(JSON.stringify((logError as jest.Mock).mock.calls)).not.toContain(USER);
    });

    test('delete', async () => {
        rpc.mockResolvedValue({ data: { ok: true }, error: null });
        const res = await remove({ bizId: BIZ, noteId: NOTE });
        expect(await res.json()).toEqual({ ok: true });
        expect(rpc).toHaveBeenCalledWith('business_client_note_delete', { p_biz_id: BIZ, p_note_id: NOTE });
    });

    test('pinned dedupes the ids and answers the items', async () => {
        const items = [{ bookingId: BOOKING, notes: [{ id: NOTE, body: SECRET }] }];
        rpc.mockResolvedValue({ data: { items }, error: null });
        const res = await pinned({ bizId: BIZ, bookingIds: [BOOKING, BOOKING.toUpperCase()] });
        expect(await res.json()).toEqual({ ok: true, items });
        expect(rpc).toHaveBeenCalledWith('business_client_pinned', { p_biz_id: BIZ, p_booking_ids: [BOOKING] });
    });

    test.each([
        ['no ids', []],
        ['201 ids', Array.from({ length: 201 }, () => BOOKING)],
        ['a bad id', ['b-1']],
    ])('pinned refuses %s with 400 CLIENT_CARD_BAD_BOOKINGS', async (_label, bookingIds) => {
        const res = await pinned({ bizId: BIZ, bookingIds });
        expect(res.status).toBe(400);
        expect((await res.json()).code).toBe('CLIENT_CARD_BAD_BOOKINGS');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the journal pages by 50 by default; a master is refused', async () => {
        const page = { total: 1, items: [{ action: 'note_created', at: '2026-12-01T10:00:00Z', actorName: 'Мира', beforeBody: null, afterBody: SECRET, beforePinned: null, afterPinned: true }] };
        rpc.mockResolvedValue({ data: page, error: null });
        const res = await audit({ bizId: BIZ, key: KEY });
        expect(await res.json()).toEqual({ ok: true, ...page });
        expect(rpc).toHaveBeenCalledWith('business_client_audit_page', { p_biz_id: BIZ, p_key: KEY, p_limit: 50, p_offset: 0 });

        rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'CLIENT_CARD_FORBIDDEN' } });
        const refused = await audit({ bizId: BIZ, key: KEY, limit: 10, offset: 10 });
        expect(refused.status).toBe(403);
        expect((await refused.json()).code).toBe('CLIENT_CARD_FORBIDDEN');
    });

    test('no session is 401 for every route', async () => {
        const { NextResponse } = await import('next/server');
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue(NextResponse.json({ ok: false }, { status: 401 }));
        expect((await create({ bizId: BIZ, key: KEY, body: 'x' })).status).toBe(401);
        expect((await remove({ bizId: BIZ, noteId: NOTE })).status).toBe(401);
        expect((await pinned({ bizId: BIZ, bookingIds: [BOOKING] })).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });
});
