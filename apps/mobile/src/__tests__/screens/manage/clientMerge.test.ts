/**
 * Client card step 3 (STEP3_CONTRACT), the data layer: the card's merged cards and suggestions (managers only),
 * the merge direction, the merge / unmerge / delete-guest-data / lookup requests exactly as the contract says
 * (POST + JSON, nothing in the URL), the error envelope (code in `code` and `details.code`, 409 for a merge
 * state), and the localized deleted-client label.
 */
import { apiRequest } from '../../../lib/api';
import {
    cardActionFailure,
    deleteFailureText,
    deleteGuestData,
    lookupClients,
    mergeClientCards,
    mergeDirection,
    mergeFailureText,
    parseLookup,
    phoneLast4,
    unmergeClientCard,
} from '../../../screens/manage/clients/clientMerge';
import { clientDisplayName, parseClientCard } from '../../../screens/manage/clients/clientsData';
import { createTranslate } from '../../../i18n/translate';
import { isDeletedClientName, localizedClientName } from '../../../utils/clientName';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const ru = createTranslate('ru');
const ky = createTranslate('ky');
const en = createTranslate('en');

const httpError = (status: number | undefined, details: Record<string, unknown> = {}) =>
    Object.assign(new Error(`HTTP ${status}`), { status, details: { ok: false, ...details } });

beforeEach(() => api.mockReset());

describe('card answer', () => {
    const merged = [{ key: 'p:+996555000456', kind: 'guest', maskedPhone: '+996 *** *** 456', mergedAt: '2026-12-10T08:00:00Z', mergedByName: 'Айгуль' }];
    const suggestions = [{ key: 'p:+996700111222', kind: 'guest', name: 'Айпери', maskedPhone: '+996 *** *** 222', visits: '3', lastVisitAt: null }];

    test('a manager gets merged cards, suggestions and the step 3 flags', () => {
        const card = parseClientCard({
            ok: true,
            client: { key: 'a:u-1', kind: 'account', name: 'Айпери', maskedPhone: '+996 *** 3456' },
            viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: true, canDeleteGuestData: true },
            merged,
            suggestions,
        });
        expect(card.merged).toEqual([{ key: 'p:+996555000456', kind: 'guest', maskedPhone: '+996 *** *** 456', mergedAt: '2026-12-10T08:00:00Z', mergedByName: 'Айгуль' }]);
        expect(card.suggestions).toEqual([{ key: 'p:+996700111222', kind: 'guest', name: 'Айпери', maskedPhone: '+996 *** *** 222', visits: 3, lastVisitAt: null }]);
        expect(card.viewer).toMatchObject({ canMerge: true, canDeleteGuestData: true });
        expect(card.client.maskedPhone).toBe('+996 *** 3456');
    });

    test('a master gets none of it, whatever the answer carries; an older server shows no actions', () => {
        const staff = parseClientCard({ viewer: { role: 'staff', canMerge: true, canDeleteGuestData: true }, merged, suggestions });
        expect(staff.merged).toEqual([]);
        expect(staff.suggestions).toEqual([]);
        expect(staff.viewer).toMatchObject({ canMerge: false, canDeleteGuestData: false });
        const old = parseClientCard({ viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true } });
        expect(old.merged).toEqual([]);
        expect(old.viewer).toMatchObject({ canMerge: false, canDeleteGuestData: false });
    });
});

describe('merge direction', () => {
    test('the guest goes into the other card; two guests: the suggested card goes into the open one; two accounts never', () => {
        expect(mergeDirection({ key: 'p:1', kind: 'guest' }, { key: 'a:u', kind: 'account' })).toEqual({ sourceKey: 'p:1', targetKey: 'a:u' });
        expect(mergeDirection({ key: 'a:u', kind: 'account' }, { key: 'p:1', kind: 'guest' })).toEqual({ sourceKey: 'p:1', targetKey: 'a:u' });
        expect(mergeDirection({ key: 'p:1', kind: 'guest' }, { key: 'p:2', kind: 'guest' })).toEqual({ sourceKey: 'p:2', targetKey: 'p:1' });
        expect(mergeDirection({ key: 'a:u', kind: 'account' }, { key: 'a:v', kind: 'account' })).toBeNull();
        expect(mergeDirection({ key: 'p:1', kind: 'guest' }, { key: 'p:1', kind: 'guest' })).toBeNull();
    });

    test('the last 4 digits of a phone', () => {
        expect(phoneLast4('+996 555 000 456')).toBe('0456');
        expect(phoneLast4('12')).toBeNull();
        expect(phoneLast4(null)).toBeNull();
    });
});

describe('requests', () => {
    test('merge, unmerge and deletion are POST + JSON with the contract bodies; nothing goes into the URL', async () => {
        api.mockResolvedValueOnce({ ok: true, rootKey: 'a:u-1' });
        await expect(mergeClientCards({ bizId: 'biz', sourceKey: 'p:+996555000456', targetKey: 'a:u-1' })).resolves.toBe('a:u-1');
        api.mockResolvedValueOnce({ ok: true, rootKey: 'a:u-1' });
        await expect(unmergeClientCard({ bizId: 'biz', key: 'p:+996555000456' })).resolves.toBe('a:u-1');
        api.mockResolvedValueOnce({ ok: true, bookings: 4, reviews: '1', queue: 0, notes: 2 });
        await expect(deleteGuestData({ bizId: 'biz', key: 'p:+996555000456', confirmLast4: '0456' })).resolves.toEqual({ bookings: 4, reviews: 1, queue: 0, notes: 2 });

        const calls = api.mock.calls.map(([endpoint, init]) => ({ endpoint, method: init?.method, body: JSON.parse(String(init?.body)) }));
        expect(calls).toEqual([
            { endpoint: '/api/dashboard/clients/merge', method: 'POST', body: { bizId: 'biz', sourceKey: 'p:+996555000456', targetKey: 'a:u-1' } },
            { endpoint: '/api/dashboard/clients/unmerge', method: 'POST', body: { bizId: 'biz', key: 'p:+996555000456' } },
            { endpoint: '/api/dashboard/clients/delete-guest-data', method: 'POST', body: { bizId: 'biz', key: 'p:+996555000456', confirmLast4: '0456' } },
        ]);
        for (const { endpoint } of calls) expect(endpoint).not.toMatch(/996/);
    });

    test('a merge answer without rootKey falls back to the target', async () => {
        api.mockResolvedValueOnce({ ok: true });
        await expect(mergeClientCards({ bizId: 'biz', sourceKey: 'p:1', targetKey: 'p:2' })).resolves.toBe('p:2');
    });

    test('lookup: POST {bizId, q}; guests, accounts and platform accounts; short queries are not sent', async () => {
        await expect(lookupClients('biz', ' a ')).resolves.toEqual([]);
        expect(api).not.toHaveBeenCalled();

        api.mockResolvedValueOnce({
            ok: true,
            items: [
                { key: 'p:+996555000456', kind: 'guest', name: 'Айпери', phone: '+996555000456', email: null, visits: 3, lastVisitAt: '2026-11-27T13:00:00Z', accountId: null },
                { key: 'a:u-1', kind: 'account', name: 'Айпери К.', phone: null, email: 'a@b.kg', visits: '2', lastVisitAt: null, accountId: 'u-1' },
                { key: 'a:u-2', kind: 'account', name: 'Новый', phone: '+996700000000', email: null, visits: 0, lastVisitAt: null, accountId: 'u-2' },
                { key: 'a:u-2', kind: 'account', name: 'Дубль' },
                { key: 'a:', kind: 'account', accountId: null },
            ],
        });
        const items = await lookupClients('biz', '  Айпери ');
        const [endpoint, init] = api.mock.calls[0];
        expect(endpoint).toBe('/api/dashboard/clients/lookup');
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ bizId: 'biz', q: 'Айпери' });
        expect(items.map((item) => [item.key, item.kind, item.accountId, item.visits])).toEqual([
            ['p:+996555000456', 'guest', null, 3],
            ['a:u-1', 'account', 'u-1', 2],
            ['a:u-2', 'account', 'u-2', 0],
        ]);
    });

    test('lookup: an account key without accountId still gets the id from the key', () => {
        expect(parseLookup({ items: [{ key: 'a:u-9', kind: 'account', name: 'X' }] })[0]).toMatchObject({ id: 'a:u-9', key: 'a:u-9', isClient: true, accountId: 'u-9' });
    });

    test('lookup: a platform account that is not a client (isClient false, key null) stays bookable, with no card', () => {
        const items = parseLookup({ items: [
            { key: null, isClient: false, kind: 'account', name: 'Новый', phone: '+996700000000', email: null, visits: 0, lastVisitAt: null, accountId: 'u-5' },
            { key: 'p:+996555000456', isClient: true, kind: 'guest', name: 'Гость', phone: '+996555000456' },
            { key: null, isClient: false, kind: 'guest', name: 'Без ключа' },
            { key: null, isClient: false, kind: 'account', accountId: null },
        ] });
        expect(items.map((item) => [item.id, item.key, item.isClient, item.kind, item.accountId])).toEqual([
            ['new:u-5', null, false, 'account', 'u-5'],
            ['p:+996555000456', 'p:+996555000456', true, 'guest', null],
        ]);
    });
});

describe('error envelope', () => {
    test('409 / CLIENT_MERGE_INVALID with a reason code', () => {
        const failure = cardActionFailure(httpError(409, { error: 'conflict', code: 'CLIENT_MERGE_INVALID', details: { code: 'CLIENT_MERGE_INVALID', reason: 'source_has_children' } }));
        expect(failure).toEqual({ kind: 'invalid', reason: 'source_has_children' });
        expect(ru(mergeFailureText(failure))).toBe('В эту карточку уже склеены другие — сначала разъедините их');
        expect(cardActionFailure(httpError(409, { code: 'CLIENT_MERGE_INVALID', message: 'account_pair' }))).toEqual({ kind: 'invalid', reason: 'account_pair' });
        expect(ru(mergeFailureText(cardActionFailure(httpError(409, {}))))).toBe('Эти карточки сейчас нельзя склеить или разъединить — обновите экран');
    });

    test('forbidden, not a guest, wrong digits, network', () => {
        expect(cardActionFailure(httpError(403, { code: 'CLIENT_MERGE_FORBIDDEN' }))).toEqual({ kind: 'forbidden' });
        const notGuest = cardActionFailure(httpError(400, { code: 'CLIENT_DELETE_NOT_GUEST', details: { code: 'CLIENT_DELETE_NOT_GUEST' } }));
        expect(notGuest).toEqual({ kind: 'notGuest' });
        expect(ru(deleteFailureText(notGuest))).toBe('Удалить данные можно только у гостя без аккаунта');
        expect(ru(deleteFailureText(cardActionFailure(httpError(400, { error: 'validation' })), 400))).toBe('Цифры не совпадают с телефоном клиента');
        expect(cardActionFailure(new Error('Network request failed'))).toEqual({ kind: 'network' });
        const mismatch = cardActionFailure(httpError(400, { error: 'validation', code: 'CLIENT_DELETE_CONFIRM_MISMATCH', details: { code: 'CLIENT_DELETE_CONFIRM_MISMATCH' } }));
        expect(mismatch).toEqual({ kind: 'confirmMismatch' });
        // 409 of the deletion is not a merge state.
        const upcoming = cardActionFailure(httpError(409, { error: 'conflict', code: 'CLIENT_DELETE_HAS_UPCOMING', details: { code: 'CLIENT_DELETE_HAS_UPCOMING' } }));
        expect(upcoming).toEqual({ kind: 'hasUpcoming' });
        expect(ru(deleteFailureText(upcoming))).toBe('У клиента есть будущие записи — сначала отмените их или проведите');
        expect(ky(deleteFailureText(upcoming))).toBe('Кардардын келечектеги жазылуулары бар — адегенде аларды жокко чыгарыңыз же өткөрүңүз');
        expect(en(deleteFailureText(upcoming))).toBe('The client has upcoming bookings — cancel or complete them first');
        expect(cardActionFailure(httpError(409, { code: 'CLIENT_DELETE_NOT_GUEST', details: { code: 'CLIENT_DELETE_NOT_GUEST' } }))).toEqual({ kind: 'notGuest' });
    });
});

describe('the deleted client label', () => {
    test('stored markers read «Удалённый клиент» in each language; real names pass through', () => {
        expect(isDeletedClientName(' Удалённый  пользователь ')).toBe(true);
        expect(isDeletedClientName('Anonymized')).toBe(true);
        expect(isDeletedClientName('Айпери')).toBe(false);
        expect(localizedClientName('Удалённый пользователь', ru)).toBe('Удалённый клиент');
        expect(localizedClientName('Anonymized', ky)).toBe('Өчүрүлгөн кардар');
        expect(localizedClientName('Удаленный клиент', en)).toBe('Deleted client');
        expect(localizedClientName('  Айпери ', ru)).toBe('Айпери');
        expect(localizedClientName('  ', ru)).toBeNull();
        expect(clientDisplayName('Anonymized', en)).toBe('Deleted client');
        expect(clientDisplayName(null, ru)).toBe('Без имени');
    });
});
