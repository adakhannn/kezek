import { frequentFirst, goesInNow, parseTakeAsks, parseVisitClaim, takeLines } from './takeClient';

const who = (name: string) => name || 'Клиент в зале';
const time = (iso: string) => iso.slice(11, 16);

describe('what the server asks before «Принять клиента»', () => {
    it('asks nothing when the visit has begun', () => {
        expect(parseTakeAsks({ entry: { id: 'e' }, changed: true })).toBeNull();
        expect(parseTakeAsks(null)).toBeNull();
    });

    it('says who waits, who is in the chair and which booking is near', () => {
        const asks = parseTakeAsks({
            entry: null,
            asks: {
                minutes: 40,
                waiting: { entry_id: 'w', status: 'waiting', client_name: 'Бакыт' },
                serving: { entry_id: 's', client_name: '' },
                booking: { start_at: '2027-01-03T15:00:00+06:00', end_at: '2027-01-03T15:30:00+06:00', now: false, client_name: 'Азамат' },
            },
        })!;
        expect(asks.waiting).toEqual({ entryId: 'w', name: 'Бакыт', called: false });
        expect(takeLines(asks, who, time)).toEqual([
            { key: 'queue.take.waiting', values: { name: 'Бакыт' } },
            { key: 'queue.take.serving', values: { name: 'Клиент в зале' } },
            { key: 'queue.take.bookingSoon', values: { name: 'Азамат', time: '15:00', min: '40' } },
        ]);
    });

    it('gives the whole time of a booking that goes on, and no name for another place', () => {
        const asks = parseTakeAsks({
            asks: {
                minutes: 30,
                booking: { start_at: '2027-01-03T14:50:00+06:00', end_at: '2027-01-03T15:20:00+06:00', now: true, client_name: 'Азамат' },
                elsewhere: { start_at: '2027-01-03T15:10:00+06:00', now: false },
            },
        })!;
        expect(takeLines(asks, who, time)).toEqual([
            { key: 'queue.take.bookingNow', values: { name: 'Азамат', time: '14:50–15:20', min: '30' } },
            { key: 'queue.take.elsewhereSoon', values: { time: '15:10', min: '30' } },
        ]);
    });
});

it('puts the services the master does most often first', () => {
    const services = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    expect(frequentFirst(services, ['c', 'b', 'c', null, 'gone']).map(({ id }) => id)).toEqual(['c', 'b', 'a', 'd']);
});

it('sends the client in when the master is idle, and never past somebody else', () => {
    const entry = { status: 'waiting', people_ahead: 0, booked_ahead: 0, master_free: true, fits_today: true };
    expect(goesInNow(entry)).toBe(true);
    expect(goesInNow({ ...entry, people_ahead: 1 })).toBe(false);
    expect(goesInNow({ ...entry, booked_ahead: 1 })).toBe(false);
    expect(goesInNow({ ...entry, master_free: false })).toBe(false);
    expect(goesInNow({ ...entry, fits_today: false })).toBe(false);
    expect(goesInNow({ ...entry, status: 'called' })).toBe(false);
});

describe('the page behind the QR of a visit', () => {
    it('knows a visit that can be taken', () => {
        expect(parseVisitClaim({
            status: 'open', own_visit: false, start_at: '2027-01-03T09:00:00+00:00', tz: 'Asia/Bishkek',
            business: { name: 'Салон', slug: 'salon' }, staff_name: 'Айгуль', services: [{ id: 's', name_ru: 'Стрижка' }],
        })).toMatchObject({ status: 'open', business: { slug: 'salon' }, services: [{ id: 's' }] });
    });

    it('says nothing but that about a visit of somebody else, and takes anything unknown for an old link', () => {
        expect(parseVisitClaim({ status: 'taken' })).toEqual({ status: 'taken' });
        expect(parseVisitClaim(null)).toEqual({ status: 'old' });
    });
});
