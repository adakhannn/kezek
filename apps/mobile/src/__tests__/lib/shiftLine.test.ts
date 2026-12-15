import { createTranslate } from '../../i18n/translate';
import {
    isBookingRowLockedError,
    linePaymentFields,
    linePaymentMethod,
    parseTipAmount,
    rowBenefit,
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
            .toEqual(['Карта', 'Чаевые: 100 сом', 'Скидка по акции: 250 сом — оплачивает бизнес']);
        expect(shiftLineNotes({ paymentMethod: 'package' }, money, createTranslate('ky'))).toEqual(['Пакет']);
        expect(shiftLineNotes({ tipAmount: 50 }, money, createTranslate('en'))).toEqual(['Tips: 50 сом']);
    });

    test('R11: a discount card line says «Скидка по карте»; an unsaved booking line says the benefit comes on save (P5)', () => {
        const ru = createTranslate('ru');
        expect(shiftLineNotes({ discountAmount: 300, discountSource: 'package' }, money, ru)).toEqual(['Скидка по карте: 300 сом — оплачивает бизнес']);
        expect(shiftLineNotes({ discountAmount: 300, discountSource: 'promotion' }, money, ru)).toEqual(['Скидка по акции: 300 сом — оплачивает бизнес']);
        expect(shiftLineNotes({ bookingId: 'b1' }, money, ru)).toEqual(['Скидку по акции или карте, если она положена, система посчитает при сохранении']);
        expect(shiftLineNotes({ bookingId: 'b1', id: 'line-1' }, money, ru)).toEqual([]);
        expect(shiftLineNotes({ id: 'line-2' }, money, createTranslate('en'))).toEqual([]);
    });

    test('item 18: the club card and the prepaid visit name their plan; snake_case rows carry it too', () => {
        const ru = createTranslate('ru');
        const en = createTranslate('en');
        const card = { discountAmount: 300, discountSource: 'package', benefitKind: 'discount_card', benefitName: 'Золотая', benefitNameEn: 'Gold' };
        expect(shiftLineNotes(card, money, ru)).toEqual(['Скидка по клубной карте «Золотая»: 300 сом — оплачивает бизнес']);
        expect(shiftLineNotes(card, money, en)).toEqual(['Club card discount “Gold”: 300 сом, paid by the business']);
        // A prepaid visit alone: the method «Пакет» gives way to the plan line.
        expect(shiftLineNotes({ id: 'l', paymentMethod: 'package', serviceAmount: 1200, ...rowBenefit({ benefit_kind: 'prepaid', benefit_name: '5 визитов', package_amount: 1200 }) }, money, ru))
            .toEqual(['Визит по пакету «5 визитов»']);
        // With other services the client paid the rest: the method and the package part.
        expect(shiftLineNotes({ id: 'l', paymentMethod: 'card', serviceAmount: 2000, benefitKind: 'prepaid', benefitName: '5 визитов', packageAmount: 1200 }, money, ru))
            .toEqual(['Карта', 'Визит по пакету «5 визитов»: 1200 сом']);
        // An older server: no plan name, the old texts.
        expect(shiftLineNotes({ discountAmount: 300, discountSource: 'package', benefitKind: 'discount_card' }, money, ru)).toEqual(['Скидка по карте: 300 сом — оплачивает бизнес']);
        expect(shiftLineNotes({ discountAmount: 100, discountSource: 'promotion', benefit_kind: 'promotion', benefit_name: 'Осень' }, money, ru)).toEqual(['Скидка по акции: 100 сом — оплачивает бизнес']);
        // The benefit is read-only: a saved ledger shows it, a command never sends it.
        const line = { id: 'l', clientName: 'А', serviceName: 'Стрижка', serviceAmount: 2000, consumablesAmount: 0, bookingId: 'b1', paymentMethod: 'card' as const, benefitKind: 'prepaid' as const, benefitName: '5 визитов', packageAmount: 1200 };
        expect(serializeShiftItems([line])[0]).not.toHaveProperty('benefitKind');
        expect(serializeShiftItems([line])[0]).not.toHaveProperty('packageAmount');
        expect(serializeShiftItems([line], { forDisplay: true })[0]).toEqual(expect.objectContaining({ benefitKind: 'prepaid', benefitName: '5 визитов', packageAmount: 1200 }));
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
