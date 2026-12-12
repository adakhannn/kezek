import { apiRequest } from '../../../lib/api';
import {
    createClientNote,
    deleteClientNote,
    fetchPinnedNotes,
    noteFailure,
    noteTextState,
    parseCardViewer,
    parseClientNotes,
    parsePinned,
    pinnedBookingIds,
    pinnedText,
    updateClientNote,
} from '../../../screens/manage/clients/clientNotes';
import { parseClientCard } from '../../../screens/manage/clients/clientsData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const bodyOf = (index: number) => JSON.parse(String(api.mock.calls[index][1]?.body));

const note = (patch: Record<string, unknown>) => ({
    id: 'n-1', body: 'x', pinned: false, bookingId: null, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
    edited: false, author: { name: 'A', isMe: false }, canEdit: false, canDelete: false, ...patch,
});

describe('client card step 2: data', () => {
    beforeEach(() => api.mockReset());

    test('viewer: a step 1 answer is a manager; a staff viewer never sees money or manages all notes', () => {
        expect(parseCardViewer(undefined)).toEqual({ role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: false, canDeleteGuestData: false });
        expect(parseCardViewer({ role: 'staff', canSeeMoney: true, canManageAllNotes: true })).toEqual({ role: 'staff', canSeeMoney: false, canManageAllNotes: false, canMerge: false, canDeleteGuestData: false });
        expect(parseCardViewer({ role: 'manager', canSeeMoney: false, canManageAllNotes: true })).toMatchObject({ canSeeMoney: false });
    });

    test('card: spent is null for a master, a number for a manager; notes null from a step 1 server', () => {
        const base = { client: { key: 'a:u' }, summary: { spent: 500 }, history: [], upcoming: [], packages: [] };
        expect(parseClientCard({ ...base, viewer: { role: 'staff' }, summary: { spent: null } }).summary.spent).toBeNull();
        expect(parseClientCard({ ...base, viewer: { role: 'staff' } }).summary.spent).toBeNull();
        expect(parseClientCard(base).summary.spent).toBe(500);
        expect(parseClientCard(base).notes).toBeNull();
        expect(parseClientCard({ ...base, notes: [] }).notes).toEqual([]);
    });

    test('notes: pinned first then newest, bad rows dropped, updatedAt defaults to createdAt', () => {
        const notes = parseClientNotes([
            note({ id: 'old', createdAt: '2026-10-01T00:00:00Z', updatedAt: undefined }),
            note({ id: 'new', createdAt: '2026-11-05T00:00:00Z' }),
            note({ id: 'pin', pinned: true, createdAt: '2026-09-01T00:00:00Z' }),
            { id: 'bad' },
        ]);
        expect(notes?.map((item) => item.id)).toEqual(['pin', 'new', 'old']);
        expect(notes?.[2].updatedAt).toBe('2026-10-01T00:00:00Z');
    });

    test('text: trimmed 1..1000', () => {
        expect(noteTextState('   ')).toEqual({ length: 0, tooLong: false, canSave: false });
        expect(noteTextState(' ab ')).toEqual({ length: 2, tooLong: false, canSave: true });
        expect(noteTextState('a'.repeat(1000)).canSave).toBe(true);
        expect(noteTextState('a'.repeat(1001))).toEqual({ length: 1001, tooLong: true, canSave: false });
    });

    test('writes are POSTs with the contract bodies, trimmed text, no key in the URL', async () => {
        api.mockResolvedValue({ ok: true, note: note({}) });
        await createClientNote({ bizId: 'biz', key: 'p:+996555123456', body: ' hi ', pinned: false });
        await createClientNote({ bizId: 'biz', key: 'a:u', body: 'hi', pinned: true, bookingId: 'b-1' });
        await updateClientNote({ bizId: 'biz', noteId: 'n-1', body: ' yo ', pinned: true, expectedUpdatedAt: 't' });
        api.mockResolvedValue({ ok: true });
        await deleteClientNote({ bizId: 'biz', noteId: 'n-1' });
        expect(api.mock.calls.map(([endpoint, options]) => [endpoint, options?.method])).toEqual([
            ['/api/dashboard/clients/notes/create', 'POST'],
            ['/api/dashboard/clients/notes/create', 'POST'],
            ['/api/dashboard/clients/notes/update', 'POST'],
            ['/api/dashboard/clients/notes/delete', 'POST'],
        ]);
        expect(bodyOf(0)).toEqual({ bizId: 'biz', key: 'p:+996555123456', body: 'hi', pinned: false });
        expect(bodyOf(1)).toEqual({ bizId: 'biz', key: 'a:u', body: 'hi', pinned: true, bookingId: 'b-1' });
        expect(bodyOf(2)).toEqual({ bizId: 'biz', noteId: 'n-1', body: 'yo', pinned: true, expectedUpdatedAt: 't' });
        expect(bodyOf(3)).toEqual({ bizId: 'biz', noteId: 'n-1' });
    });

    test('failures: conflict, forbidden, not found, bad body, bad booking, network', () => {
        const err = (status: number | undefined, details: Record<string, unknown> = {}) => Object.assign(new Error('x'), { status, details });
        expect(noteFailure(err(409))).toBe('conflict');
        expect(noteFailure(err(400, { error: 'validation', code: 'CLIENT_NOTE_CONFLICT' }))).toBe('conflict');
        expect(noteFailure(err(403))).toBe('forbidden');
        expect(noteFailure(err(404))).toBe('notFound');
        expect(noteFailure(err(400))).toBe('badBody');
        expect(noteFailure(err(400, { message: 'CLIENT_NOTE_BAD_BOOKING' }))).toBe('badBooking');
        expect(noteFailure(new Error('Network request failed'))).toBe('network');
        expect(noteFailure(err(500))).toBe('failed');
    });

    test('pinned: distinct sorted ids, one call per 200, empty entries dropped', async () => {
        expect(pinnedBookingIds(['b', null, 'a', 'b', undefined, ''])).toEqual(['a', 'b']);
        expect(parsePinned({ ok: true, items: [{ bookingId: 'a', notes: [{ id: '1', body: 'x' }] }, { bookingId: 'b', notes: [] }] })).toEqual({ a: [{ id: '1', body: 'x' }] });

        api.mockImplementation(async (_endpoint, options) => {
            const ids = JSON.parse(String(options?.body)).bookingIds as string[];
            return { ok: true, items: ids.slice(0, 1).map((bookingId) => ({ bookingId, notes: [{ id: `n-${bookingId}`, body: bookingId }] })) };
        });
        const ids = Array.from({ length: 250 }, (_, index) => `b-${String(index).padStart(3, '0')}`);
        const result = await fetchPinnedNotes('biz', [...ids, ...ids]);
        expect(api).toHaveBeenCalledTimes(2);
        expect(bodyOf(0).bookingIds).toHaveLength(200);
        expect(bodyOf(1).bookingIds).toHaveLength(50);
        expect(Object.keys(result)).toEqual(['b-000', 'b-200']);
        expect(pinnedText(result, 'b-000')).toBe('b-000');
        expect(pinnedText(result, 'b-001')).toBeNull();
        expect(pinnedText(result, null)).toBeNull();
    });
});
