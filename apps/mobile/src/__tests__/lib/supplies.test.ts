/**
 * «Закупки» helpers (supplies CONTRACT §3, §6, ARCH_REVIEW I7/I11): checklist order, when the feature is hidden,
 * the counted texts and the refusal texts in ru, ky and en.
 */
import { SUPPLY_ERROR_CODES } from '@shared-client/supplies';

import { createTranslate, translatePlural } from '../../i18n';
import {
    duplicateItem,
    retryAfterMs,
    sortSupplyItems,
    suppliesErrorText,
    suppliesFailure,
    suppliesUnavailable,
    supplyItemLines,
} from '../../lib/supplies';
import { httpError, supplyItem } from '../screens/suppliesFixtures';

const [ru, ky, en] = (['ru', 'ky', 'en'] as const).map(createTranslate);

describe('checklist order', () => {
    const items = [
        supplyItem({ id: '1', name: 'Шампунь', urgency: 'none', createdAt: '2026-12-01T00:00:00Z' }),
        supplyItem({ id: '2', name: 'Фольга', urgency: 'low', createdAt: '2026-12-02T00:00:00Z' }),
        supplyItem({ id: '3', name: 'Ёршик', urgency: 'out', createdAt: '2026-12-03T00:00:00Z' }),
        supplyItem({ id: '4', name: 'Бритвы', urgency: 'none', createdAt: '2026-12-04T00:00:00Z' }),
        supplyItem({ id: '5', name: 'Гель', urgency: 'out', createdAt: '2026-12-05T00:00:00Z' }),
    ];

    test('shopping: out, low, none, then the name', () => {
        expect(sortSupplyItems(items, 'shopping').map((item) => item.name)).toEqual(['Гель', 'Ёршик', 'Фольга', 'Бритвы', 'Шампунь']);
    });

    test('open: out, low, none, then the time it was added', () => {
        expect(sortSupplyItems(items, 'open').map((item) => item.id)).toEqual(['3', '5', '2', '1', '4']);
        // The input is not changed.
        expect(items.map((item) => item.id)).toEqual(['1', '2', '3', '4', '5']);
    });
});

describe('feature visibility (ARCH_REVIEW I7)', () => {
    test('hidden only on 503 service_unavailable and an older server\'s 404', () => {
        expect(suppliesUnavailable(httpError(503, 'service_unavailable'))).toBe(true);
        expect(suppliesUnavailable(httpError(404, 'Not Found'))).toBe(true);
        expect(suppliesUnavailable(httpError(503, 'supply_busy'))).toBe(false);
        expect(suppliesUnavailable(httpError(404, 'not_found'))).toBe(false);
        expect(suppliesUnavailable(httpError(403, 'forbidden'))).toBe(false);
        expect(suppliesUnavailable(httpError(500, 'internal'))).toBe(false);
        expect(suppliesUnavailable(new Error('Network request failed'))).toBe(false);
    });

    test('Retry-After in seconds or as a date', () => {
        const withHeader = (value: string | null) => ({ response: { headers: { get: () => value } } });
        expect(retryAfterMs(withHeader('30'))).toBe(30_000);
        expect(retryAfterMs(withHeader(null))).toBeNull();
        expect(retryAfterMs(new Error('x'))).toBeNull();
        expect(retryAfterMs(withHeader(new Date(Date.now() + 5_000).toUTCString()))).toBeGreaterThan(0);
    });
});

describe('counted texts', () => {
    test('«просили 2 человека» and «12 пунктов» agree with the number in each language', () => {
        expect([1, 2, 5, 21].map((count) => translatePlural(ru, 'supplies.requesters', count)))
            .toEqual(['просил 1 человек', 'просили 2 человека', 'просили 5 человек', 'просил 21 человек']);
        expect([1, 3, 12, 22].map((count) => translatePlural(ru, 'supplies.items', count)))
            .toEqual(['1 пункт', '3 пункта', '12 пунктов', '22 пункта']);
        expect(translatePlural(ky, 'supplies.requesters', 2)).toBe('2 киши сурады');
        expect(translatePlural(ky, 'supplies.items', 12)).toBe('12 нерсе');
        expect([1, 2].map((count) => translatePlural(en, 'supplies.requesters', count))).toEqual(['1 person asked', '2 people asked']);
        expect([1, 12].map((count) => translatePlural(en, 'supplies.items', count))).toEqual(['1 item', '12 items']);
    });

    test('an item line: quantity and requesters, a former author, the note', () => {
        expect(supplyItemLines(supplyItem({ qty: '2 коробки', requestersCount: 2, note: 'Синие' }), ru)).toEqual(['2 коробки · просили 2 человека', 'Синие']);
        expect(supplyItemLines(supplyItem({ createdByFormer: true, createdByName: null }), ru)).toEqual(['бывший сотрудник']);
        expect(supplyItemLines(supplyItem({ createdByName: 'Айбек' }), en)).toEqual(['Айбек']);
    });

    test('the UI name is «Закупки» / «Сатып алуулар» / Supplies, never «Расходники»', () => {
        expect([ru, ky, en].map((t) => t('supplies.title'))).toEqual(['Закупки', 'Сатып алуулар', 'Supplies']);
        expect([ru, ky, en].map((t) => t('manageSupplies.title'))).toEqual(['Закупки', 'Сатып алуулар', 'Supplies']);
    });
});

describe('refusal texts', () => {
    test('every supplies error code has its own text in ru, ky and en', () => {
        for (const t of [ru, ky, en]) {
            const texts = SUPPLY_ERROR_CODES.map((code) => suppliesErrorText(suppliesFailure(httpError(409, code, { limit: 200 })), t));
            for (const text of texts) {
                expect(text).not.toMatch(/supplies\.|server text/);
                expect(text.length).toBeGreaterThan(5);
            }
            expect(new Set(texts).size).toBe(texts.length);
        }
        expect(suppliesErrorText(suppliesFailure(httpError(409, 'supply_limit', { limit: 200 })), ru)).toContain('200');
        // An unknown refusal shows the server's localized text.
        expect(suppliesErrorText(suppliesFailure(httpError(500, 'internal')), ru)).toBe('server text');
    });

    test('the item of a 409 supply_duplicate is read defensively', () => {
        const item = supplyItem({ id: 'dup' });
        expect(duplicateItem(suppliesFailure(httpError(409, 'supply_duplicate', { item })))?.id).toBe('dup');
        expect(duplicateItem(suppliesFailure(httpError(409, 'supply_duplicate', { item: 'x' })))).toBeNull();
        expect(duplicateItem(suppliesFailure(httpError(409, 'supply_limit', { item })))).toBeNull();
    });
});
