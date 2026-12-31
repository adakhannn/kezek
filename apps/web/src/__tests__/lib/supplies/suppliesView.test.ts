import type { SupplyHistoryRound } from '@shared-client/supplies';

import { manageSuppliesEn as mobileManageEn } from '../../../../../mobile/src/i18n/dictionaries/manageSupplies.en';
import { manageSuppliesKy as mobileManageKy } from '../../../../../mobile/src/i18n/dictionaries/manageSupplies.ky';
import { manageSuppliesRu as mobileManageRu } from '../../../../../mobile/src/i18n/dictionaries/manageSupplies.ru';
import { suppliesEn as mobileEn } from '../../../../../mobile/src/i18n/dictionaries/supplies.en';
import { suppliesKy as mobileKy } from '../../../../../mobile/src/i18n/dictionaries/supplies.ky';
import { suppliesRu as mobileRu } from '../../../../../mobile/src/i18n/dictionaries/supplies.ru';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { supplyItem } from '@/__tests__/helpers/supplyFixtures';
import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { manageSuppliesEn } from '@/app/_components/i18n/dictionaries/manageSupplies.en';
import { manageSuppliesKy } from '@/app/_components/i18n/dictionaries/manageSupplies.ky';
import { manageSuppliesRu } from '@/app/_components/i18n/dictionaries/manageSupplies.ru';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import { suppliesEn } from '@/app/_components/i18n/dictionaries/supplies.en';
import { suppliesKy } from '@/app/_components/i18n/dictionaries/supplies.ky';
import { suppliesRu } from '@/app/_components/i18n/dictionaries/supplies.ru';
import {
    duplicateItem,
    historyRoundLines,
    nextDay,
    parseTotalAmount,
    plannedTitle,
    plural,
    pluralForm,
    retryAfterMs,
    sortSupplyItems,
    suppliesErrorText,
    suppliesFetch,
    suppliesHidden,
    supplyItemActions,
    supplyItemLines,
    type SuppliesT,
} from '@/lib/supplies/suppliesView';

holdDate('2026-12-09T06:00:00Z');

const t: SuppliesT = (key) => (ru as Record<string, string>)[key] ?? key;
const tEn: SuppliesT = (key) => (en as Record<string, string>)[key] ?? key;

describe('site dictionaries', () => {
    test('the same keys and texts as the app (supplies.*, manageSupplies.*), in ru, ky and en', () => {
        expect(suppliesRu).toEqual(mobileRu);
        expect(suppliesKy).toEqual(mobileKy);
        expect(suppliesEn).toEqual(mobileEn);
        expect(manageSuppliesRu).toEqual(mobileManageRu);
        expect(manageSuppliesKy).toEqual(mobileManageKy);
        expect(manageSuppliesEn).toEqual(mobileManageEn);
    });

    test('registered in every locale, never «Расходники»', () => {
        for (const dictionary of [ru, ky, en] as Record<string, string>[]) {
            expect(dictionary['supplies.actions.also']).toBeTruthy();
            expect(dictionary['manageSupplies.finish']).toBeTruthy();
        }
        const texts = [...Object.values(suppliesRu), ...Object.values(manageSuppliesRu)].join('\n');
        expect(texts).not.toMatch(/[Рр]асходник/);
        expect(ru['supplies.actions.also']).toBe('Тоже нужно');
    });
});

describe('suppliesView', () => {
    test('plural forms as the app: ru one/few/many, ky one, en one/many', () => {
        expect([1, 2, 5, 11, 21, 22, 25].map((n) => pluralForm(n, 'ru'))).toEqual(['one', 'few', 'many', 'many', 'one', 'few', 'many']);
        expect(pluralForm(5, 'ky')).toBe('one');
        expect([1, 2].map((n) => pluralForm(n, 'en'))).toEqual(['one', 'many']);
        expect(plural(t, 'ru', 'supplies.items', 3)).toBe('3 пункта');
        expect(plural(tEn, 'en', 'supplies.items', 3)).toBe('3 items');
    });

    test('order: urgency, then added time while open and the name while shopping', () => {
        const items = [
            supplyItem({ id: 'a', name: 'Ватные диски', createdAt: '2026-12-09T03:00:00Z' }),
            supplyItem({ id: 'b', name: 'Лак', urgency: 'out', createdAt: '2026-12-09T04:00:00Z' }),
            supplyItem({ id: 'c', name: 'Бумага', createdAt: '2026-12-09T05:00:00Z' }),
            supplyItem({ id: 'd', name: 'Ацетон', urgency: 'low', createdAt: '2026-12-09T06:00:00Z' }),
        ];
        expect(sortSupplyItems(items, 'open').map((item) => item.id)).toEqual(['b', 'd', 'a', 'c']);
        expect(sortSupplyItems(items, 'shopping').map((item) => item.id)).toEqual(['b', 'd', 'c', 'a']);
    });

    test('item lines: quantity, requesters or author, note', () => {
        expect(supplyItemLines(supplyItem({ qty: '2 коробки', note: 'Марка X' }), t, 'ru')).toEqual(['2 коробки · Айгерим', 'Марка X']);
        expect(supplyItemLines(supplyItem({ requestersCount: 3 }), t, 'ru')).toEqual(['просили 3 человека']);
        expect(supplyItemLines(supplyItem({ createdByFormer: true, createdByName: null }), t, 'ru')).toEqual(['бывший сотрудник']);
        expect(plannedTitle(null, t, 'ru')).toBe('Дата закупки не назначена');
        expect(plannedTitle('2026-12-18', t, 'ru')).toBe('Закупка: Пт, 18 дек.');
    });

    test('actions per viewer (SPEC §2)', () => {
        const manager = { canManage: true, canAdd: true };
        const master = { canManage: false, canAdd: true };
        expect(supplyItemActions(supplyItem(), manager)).toEqual(['bought', 'not_found', 'edit', 'remove']);
        expect(supplyItemActions(supplyItem({ status: 'bought' }), manager)).toEqual(['unmark', 'not_found', 'remove']);
        expect(supplyItemActions(supplyItem({ status: 'removed' }), manager)).toEqual(['restore']);
        expect(supplyItemActions(supplyItem({ status: 'carried' }), manager)).toEqual([]);
        expect(supplyItemActions(supplyItem(), { ...manager, readOnly: true })).toEqual([]);
        expect(supplyItemActions(supplyItem({ isOwn: true }), master)).toEqual(['edit', 'remove']);
        expect(supplyItemActions(supplyItem({ isOwn: true, status: 'removed' }), master)).toEqual(['restore']);
        expect(supplyItemActions(supplyItem({ isOwn: true, status: 'bought' }), master)).toEqual([]);
        expect(supplyItemActions(supplyItem(), master)).toEqual(['also']);
        expect(supplyItemActions(supplyItem(), { canManage: false, canAdd: false })).toEqual([]);
    });

    test('refusal texts branch on the error code, never leak a raw message except validation', () => {
        const failure = (error: string, details: Record<string, unknown> = {}, message = 'raw') => ({ error, details, message });
        expect(suppliesErrorText(failure('supply_limit', { limit: 200 }), t)).toBe('В списке уже 200 пунктов — больше добавить нельзя.');
        expect(suppliesErrorText(failure('supply_round_done'), t)).toBe('Эта закупка уже завершена. Список обновлён.');
        expect(suppliesErrorText(failure('supply_busy'), t)).toBe('Сейчас много запросов. Повторите через несколько секунд.');
        expect(suppliesErrorText(failure('rate_limit'), t)).toBe('Сейчас много запросов. Повторите через несколько секунд.');
        expect(suppliesErrorText(failure('validation', {}, 'Название слишком длинное'), t)).toBe('Название слишком длинное');
        expect(suppliesErrorText(failure('internal', {}, ''), t)).toBe('Не удалось сохранить. Попробуйте ещё раз.');
        const listed = supplyItem({ id: 'dup' });
        expect(duplicateItem(failure('supply_duplicate', { item: listed }))).toEqual(listed);
        expect(duplicateItem(failure('supply_duplicate', { item: { id: 1 } }))).toBeNull();
        expect(duplicateItem(failure('supply_limit', { item: listed }))).toBeNull();
    });

    test('hidden: 503 except supply_busy, 404 except not_found', () => {
        expect(suppliesHidden({ ok: false, status: 503, error: 'service_unavailable' })).toBe(true);
        expect(suppliesHidden({ ok: false, status: 503, error: 'supply_busy' })).toBe(false);
        expect(suppliesHidden({ ok: false, status: 404, error: 'internal' })).toBe(true);
        expect(suppliesHidden({ ok: false, status: 404, error: 'not_found' })).toBe(false);
        expect(suppliesHidden({ ok: false, status: 403, error: 'forbidden' })).toBe(false);
    });

    test('amount «1 250,50», next day and Retry-After', () => {
        expect(parseTotalAmount('1 250,50')).toBe(1250.5);
        expect(parseTotalAmount('')).toBeNull();
        expect(parseTotalAmount('12,345')).toBe('invalid');
        expect(parseTotalAmount('10000001')).toBe('invalid');
        expect(parseTotalAmount('-1')).toBe('invalid');
        expect(nextDay('2026-12-31')).toBe('2027-01-01');
        expect(retryAfterMs('5')).toBe(5000);
        expect(retryAfterMs('9999')).toBe(600_000);
        expect(retryAfterMs(null)).toBeNull();
    });

    test('history lines: finished date, counts and the amount', () => {
        const round: SupplyHistoryRound = {
            id: 'r1', branchId: 'b1', status: 'done', plannedDate: '2026-12-08', note: null, startedAt: null,
            finishedAt: '2026-12-08T10:00:00.000Z', totalAmount: 1250.5, suggestedNextDate: null, finishedByName: 'Айбек',
            boughtCount: 5, carriedCount: 2, removedCount: 0,
        };
        const lines = historyRoundLines(round, t, 'ru', 'Asia/Bishkek');
        expect(lines.title).toBe('Закупка 8 дек.');
        expect(lines.subtitle.replace(/\s/g, ' ')).toBe('куплено: 5 · перенесено: 2 · 1 250,5 сом');
    });

    test('suppliesFetch: the envelope, the refusal with details and Retry-After, a network failure', async () => {
        const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
            ({ ok: status < 400, status, json: async () => body, headers: { get: (name: string) => headers[name] ?? null } }) as unknown as Response;
        global.fetch = jest.fn()
            .mockResolvedValueOnce(reply(200, { ok: true, data: { x: 1 } }))
            .mockResolvedValueOnce(reply(503, { ok: false, error: 'supply_busy', message: ' Занято ', details: { a: 1 } }, { 'Retry-After': '5' }))
            .mockRejectedValueOnce(new Error('offline')) as unknown as typeof fetch;
        expect(await suppliesFetch('/x')).toEqual({ ok: true, status: 200, data: { x: 1 } });
        expect(await suppliesFetch('/x')).toEqual({ ok: false, status: 503, error: 'supply_busy', message: 'Занято', details: { a: 1 }, retryAfterMs: 5000 });
        expect(await suppliesFetch('/x')).toMatchObject({ ok: false, status: 0, error: 'network' });
    });
});
