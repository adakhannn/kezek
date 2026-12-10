import { createTranslate } from '../../i18n/translate';
import {
    isBookingRowLockedError,
    linePaymentFields,
    linePaymentMethod,
    parseTipAmount,
    shiftLineNotes,
} from '../../lib/shiftLine';
import { editShiftLedger, removeShiftItem, serializeShiftItems } from '../../screens/shiftQuick/commandProtocol';

const money = (value: number) => `${value} сом`;

describe('a shift line\'s payment, tip and discount (FINANCE_RULES wave 2a)', () => {
    test('a line without a method (before wave 2a) was paid in cash', () => {
        expect(linePaymentMethod(undefined)).toBe('cash');
        expect(linePaymentMethod('card')).toBe('card');
        expect(linePaymentMethod('bitcoin')).toBe('cash');
    });

    test('the tip is empty or a number 0…100 000 000', () => {
        expect(parseTipAmount('')).toBe(0);
        expect(parseTipAmount('150,5')).toBe(150.5);
        expect(parseTipAmount('-1')).toBeNull();
        expect(parseTipAmount('abc')).toBeNull();
    });

    test('a package line leaves its method to the server', () => {
        expect(linePaymentFields('package', 0)).toEqual({ tipAmount: 0 });
        expect(linePaymentFields('transfer', undefined)).toEqual({ paymentMethod: 'transfer' });
    });

    test('notes under a line: a non-cash method, the tip and the promotion discount, in each language', () => {
        expect(shiftLineNotes({ paymentMethod: 'cash' }, money, createTranslate('ru'))).toEqual([]);
        expect(shiftLineNotes({ paymentMethod: 'card', tipAmount: 100, discountAmount: 250 }, money, createTranslate('ru')))
            .toEqual(['Карта', 'Чаевые: 100 сом', 'Скидка по акции: 250 сом — оплачивает салон']);
        expect(shiftLineNotes({ paymentMethod: 'package' }, money, createTranslate('ky'))).toEqual(['Пакет']);
        expect(shiftLineNotes({ tipAmount: 50 }, money, createTranslate('en'))).toEqual(['Tips: 50 сом']);
    });

    test('R11: a discount card line says «Скидка по карте»; an unsaved booking line says the benefit comes on save (P5)', () => {
        const ru = createTranslate('ru');
        expect(shiftLineNotes({ discountAmount: 300, discountSource: 'package' }, money, ru)).toEqual(['Скидка по карте: 300 сом — оплачивает салон']);
        expect(shiftLineNotes({ discountAmount: 300, discountSource: 'promotion' }, money, ru)).toEqual(['Скидка по акции: 300 сом — оплачивает салон']);
        expect(shiftLineNotes({ bookingId: 'b1' }, money, ru)).toEqual(['Скидку по акции или карте, если она положена, система посчитает при сохранении']);
        expect(shiftLineNotes({ bookingId: 'b1', id: 'line-1' }, money, ru)).toEqual([]);
        expect(shiftLineNotes({ id: 'line-2' }, money, createTranslate('en'))).toEqual([]);
    });

    test('the booking row refusal is recognised by its 409 text in any app language', () => {
        for (const locale of ['ru', 'ky', 'en'] as const) {
            const error = Object.assign(new Error(createTranslate(locale)('finance.bookingRowLocked')), { status: 409 });
            expect(isBookingRowLockedError(error)).toBe(true);
        }
        expect(isBookingRowLockedError(Object.assign(new Error('Смена изменилась'), { status: 409 }))).toBe(false);
        expect(isBookingRowLockedError(Object.assign(new Error(createTranslate('ru')('finance.bookingRowLocked')), { status: 400 }))).toBe(false);
    });
});

describe('the master\'s ledger commands with booking rows', () => {
    const base = {
        expectedShiftId: 'shift-1',
        expectedRevision: 2,
        items: [
            { id: 'b', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 400, consumablesAmount: 0, bookingId: 'booking-1', paymentMethod: 'package' as const, discountAmount: 100 },
            { id: 'm', clientName: 'Бакыт', serviceName: '', serviceAmount: 300, consumablesAmount: 0, bookingId: null },
        ],
    };

    test('commands never carry the discount or a package method; a shown ledger keeps both', () => {
        expect(serializeShiftItems(base.items)[0]).not.toHaveProperty('discountAmount');
        expect(serializeShiftItems(base.items)[0]).not.toHaveProperty('paymentMethod');
        expect(serializeShiftItems(base.items, { forDisplay: true })[0]).toEqual(expect.objectContaining({ paymentMethod: 'package', discountAmount: 100 }));
    });

    test('editing a booking row changes its money but keeps its booking and client', () => {
        const next = editShiftLedger({ base, itemId: 'b', item: { clientName: 'X', serviceName: 'Y', serviceAmount: 500, consumablesAmount: 0, bookingId: null, tipAmount: 50 } });
        expect(next.items[0]).toEqual(expect.objectContaining({ id: 'b', bookingId: 'booking-1', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 500, tipAmount: 50 }));
    });

    test('a booking row is still never removed', () => {
        expect(() => removeShiftItem(base, 'b')).toThrow();
        expect(removeShiftItem(base, 'm').items.map((item) => item.id)).toEqual(['b']);
    });
});
