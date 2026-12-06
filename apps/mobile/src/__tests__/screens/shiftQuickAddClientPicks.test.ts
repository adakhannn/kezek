import {
    applyServiceSelection,
    bookingPicks,
    localizedServiceName,
    selectedServiceIds,
    servicePrice,
} from '../../screens/shiftQuick/addClientPicks';
import type { StaffService } from '../../screens/staff/useStaffServices';

const service = (overrides: Partial<StaffService>): StaffService => ({
    id: 'svc', name_ru: 'Услуга', name_ky: null, name_en: null, duration_min: 30, price_from: null, price_to: null, ...overrides,
});

const HAIRCUT = service({ id: 'haircut', name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut', price_from: 500, price_to: 800 });
const BEARD = service({ id: 'beard', name_ru: 'Борода', name_en: 'Beard', price_to: 300 });
const CONSULT = service({ id: 'consult', name_ru: 'Консультация' });
const SERVICES = [HAIRCUT, BEARD, CONSULT];

describe('service chips of the add-client form', () => {
    test('a service fills its lower price, or the only one it has, or nothing', () => {
        expect(servicePrice(HAIRCUT)).toBe(500);
        expect(servicePrice(BEARD)).toBe(300);
        expect(servicePrice(CONSULT)).toBeNull();
    });

    test('names follow the language with Russian as the fallback', () => {
        expect(localizedServiceName(HAIRCUT, 'ky')).toBe('Чач кырктыруу');
        expect(localizedServiceName(BEARD, 'ky')).toBe('Борода');
        expect(localizedServiceName(BEARD, 'en')).toBe('Beard');
    });

    test('choosing services writes «A + B» and sums the known prices', () => {
        expect(applyServiceSelection(['beard', 'haircut'], SERVICES, 'ru')).toEqual({ serviceName: 'Стрижка + Борода', amount: 800 });
        expect(applyServiceSelection(['consult'], SERVICES, 'ru')).toEqual({ serviceName: 'Консультация', amount: null });
        expect(applyServiceSelection([], SERVICES, 'ru')).toEqual({ serviceName: '', amount: null });
    });

    test('the chips reflect the service text in any language, so an edited row shows its services', () => {
        expect(selectedServiceIds('Haircut + борода', SERVICES)).toEqual(['haircut', 'beard']);
        expect(selectedServiceIds('Стрижка модельная', SERVICES)).toEqual([]);
        expect(selectedServiceIds('', SERVICES)).toEqual([]);
    });
});

describe('today\'s bookings of the add-client form', () => {
    const bookings = [
        { id: 'b-late', client_name: null, client_phone: '+996555000111', start_at: '2026-12-06T09:00:00+00:00', services: { name_ru: 'Борода', name_en: 'Beard' } },
        { id: 'b-early', client_name: 'Айгуль', client_phone: null, start_at: '2026-12-06T04:00:00+00:00', services: [{ name_ru: 'Стрижка', name_en: 'Haircut' }] },
        { id: 'b-in-shift', client_name: 'Бакыт', client_phone: null, start_at: '2026-12-06T05:00:00+00:00', services: null },
        { id: 'b-unknown', client_name: '', client_phone: null, start_at: '2026-12-06T10:00:00+00:00', services: { name_ru: 'Маникюр' } },
    ];
    const items = [{ clientName: 'Бакыт', serviceName: '', serviceAmount: 0, consumablesAmount: 0, bookingId: 'b-in-shift' }];

    test('bookings already in the shift are left out; the rest come soonest first with the price of the master\'s service', () => {
        const picks = bookingPicks(bookings, items, SERVICES, 'ru', 'Asia/Bishkek', 'Клиент');
        expect(picks.map(pick => pick.id)).toEqual(['b-early', 'b-late', 'b-unknown']);
        expect(picks[0]).toEqual({ id: 'b-early', clientName: 'Айгуль', serviceName: 'Стрижка', time: '10:00', amount: 500, label: '10:00 · Айгуль · Стрижка' });
        expect(picks[1]).toEqual(expect.objectContaining({ clientName: '+996555000111', amount: 300, time: '15:00' }));
        expect(picks[2]).toEqual(expect.objectContaining({ clientName: 'Клиент', serviceName: 'Маникюр', amount: null }));
    });

    test('an old cached payload without bookings gives no picks', () => {
        expect(bookingPicks(undefined, [], SERVICES, 'en', null, 'Client')).toEqual([]);
    });
});
