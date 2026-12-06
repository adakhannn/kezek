import {
    applyServiceSelection,
    bookingAmount,
    bookingPicks,
    localizedServiceName,
    selectedServiceIds,
    servicePrice,
} from '../../screens/shiftQuick/addClientPicks';
import { toStaffServices, type StaffService } from '../../screens/staff/useStaffServices';

const service = (overrides: Partial<StaffService>): StaffService => ({
    id: 'svc', name_ru: 'Услуга', name_ky: null, name_en: null, duration_min: 30, price_from: null, price_to: null, ...overrides,
});

const HAIRCUT = service({ id: 'haircut', name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut', price_from: 500, price_to: 800 });
const BEARD = service({ id: 'beard', name_ru: 'Борода', name_en: 'Beard', price_to: 300 });
const CONSULT = service({ id: 'consult', name_ru: 'Консультация' });
const SERVICES = [HAIRCUT, BEARD, CONSULT];

describe('service chips of the add-client form', () => {
    test('a service fills the server catalog price: the midpoint of its range, or the only bound, or nothing', () => {
        expect(servicePrice(HAIRCUT)).toBe(650);
        expect(servicePrice(BEARD)).toBe(300);
        expect(servicePrice(CONSULT)).toBeNull();
        // An odd sum keeps its tyiyn, as private.booking_catalog_amount does.
        expect(servicePrice({ price_from: 1000, price_to: 1501 })).toBe(1250.5);
        expect(servicePrice({ price_from: 0, price_to: 0 })).toBeNull();
    });

    test('a range starting at 0 still fills a price (prod «LIVE TEST Service 31 Рус», price_from 0, price_to 300)', () => {
        // The exact row shape useStaffServices gets from service_staff → services in prod (Тестовый бизнес 2).
        const rows = [{
            is_active: true,
            service_id: '99c03a5d-1919-44cf-8de7-f86bc209e561',
            services: {
                id: '99c03a5d-1919-44cf-8de7-f86bc209e561',
                name_ru: 'LIVE TEST Service 31 Рус',
                name_ky: 'LIVE TEST Service 31 Кыргыз',
                name_en: 'LIVE TEST Service 31 Еng',
                duration_min: 30,
                price_from: 0,
                price_to: 300,
                active: true,
            },
        }];
        const live = toStaffServices(rows);
        expect(servicePrice(live[0])).toBe(150);
        expect(applyServiceSelection([live[0].id], live, 'ru')).toEqual({ serviceName: 'LIVE TEST Service 31 Рус', amount: 150 });
    });

    test('names follow the language with Russian as the fallback', () => {
        expect(localizedServiceName(HAIRCUT, 'ky')).toBe('Чач кырктыруу');
        expect(localizedServiceName(BEARD, 'ky')).toBe('Борода');
        expect(localizedServiceName(BEARD, 'en')).toBe('Beard');
    });

    test('choosing services writes «A + B» and sums the known prices', () => {
        expect(applyServiceSelection(['beard', 'haircut'], SERVICES, 'ru')).toEqual({ serviceName: 'Стрижка + Борода', amount: 950 });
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
        // An older payload: no catalog price, the service found by id among the master's services.
        { id: 'b-late', client_name: null, client_phone: '+996555000111', start_at: '2026-12-06T09:00:00+00:00', services: { name_ru: 'Борода', name_en: 'Beard', service_id: 'beard' } },
        // The server's catalog price of the whole booking wins over any service price.
        { id: 'b-early', client_name: 'Айгуль', client_phone: null, start_at: '2026-12-06T04:00:00+00:00', catalog_amount: 650, services: [{ name_ru: 'Стрижка', name_en: 'Haircut', service_id: 'haircut', price_from: 500, price_to: 800 }] },
        { id: 'b-in-shift', client_name: 'Бакыт', client_phone: null, start_at: '2026-12-06T05:00:00+00:00', services: null },
        { id: 'b-unknown', client_name: '', client_phone: null, start_at: '2026-12-06T10:00:00+00:00', services: { name_ru: 'Маникюр' } },
    ];
    const items = [{ clientName: 'Бакыт', serviceName: '', serviceAmount: 0, consumablesAmount: 0, bookingId: 'b-in-shift' }];

    test('bookings already in the shift are left out; the rest come soonest first with the price of the master\'s service', () => {
        const picks = bookingPicks(bookings, items, SERVICES, 'ru', 'Asia/Bishkek', 'Клиент');
        expect(picks.map(pick => pick.id)).toEqual(['b-early', 'b-late', 'b-unknown']);
        expect(picks[0]).toEqual({ id: 'b-early', clientName: 'Айгуль', serviceName: 'Стрижка', time: '10:00', amount: 650, label: '10:00 · Айгуль · Стрижка' });
        expect(picks[1]).toEqual(expect.objectContaining({ clientName: '+996555000111', amount: 300, time: '15:00' }));
        expect(picks[2]).toEqual(expect.objectContaining({ clientName: 'Клиент', serviceName: 'Маникюр', amount: null }));
    });

    test('an old cached payload without bookings gives no picks', () => {
        expect(bookingPicks(undefined, [], SERVICES, 'en', null, 'Client')).toEqual([]);
    });

    test('the price never comes from a matching name: same-named services in another language or another master give nothing', () => {
        // «Стрижка» is the master's service by name, but the booking names a different service id.
        expect(bookingAmount({}, [{ name_ru: 'Стрижка', service_id: 'other-master-cut' }], SERVICES)).toBeNull();
        // Without an id the booking's own catalog prices still count (the same catalog rule).
        expect(bookingAmount({}, [{ name_ru: 'Стрижка', price_from: null, price_to: 900 }], SERVICES)).toBe(900);
        expect(bookingAmount({ catalog_amount: 0 }, [{ name_ru: 'Борода', service_id: 'beard' }], SERVICES)).toBe(300);
        expect(bookingAmount({ catalog_amount: 1200 }, [], SERVICES)).toBe(1200);
    });
});
