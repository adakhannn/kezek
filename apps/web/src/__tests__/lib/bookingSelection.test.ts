import {
    bookingStripDays,
    filterStaffForServices,
    servicesWithStaff,
    staffForBranch,
    workingDaysOf,
} from '@/app/b/[slug]/bookingSelection';
import { dayName, dayParts, durationLabel, priceLabel, servicesSummary, shortMonth, whenLine } from '@/app/b/[slug]/flow/bookingFormat';

const staff = [
    { id: 'home', branch_id: 'branch-1' },
    { id: 'visitor', branch_id: 'branch-2' },
    { id: 'elsewhere', branch_id: 'branch-2' },
];
const links = [
    { service_id: 'cut', staff_id: 'home' },
    { service_id: 'cut', staff_id: 'visitor' },
    { service_id: 'color', staff_id: 'visitor' },
    { service_id: 'color', staff_id: 'home', is_active: false },
];

describe('booking choices (the same rules as the app)', () => {
    test('a branch offers its own masters and those working there on a booking day', () => {
        const locations = [{ staff_id: 'visitor', branch_id: 'branch-1', date_on: '2026-12-09' }];
        expect(staffForBranch(staff, 'branch-1', locations).map((person) => person.id)).toEqual(['home', 'visitor']);
        expect(staffForBranch(staff, 'branch-1', []).map((person) => person.id)).toEqual(['home']);
    });

    test('only masters doing every chosen service are offered; inactive links do not count', () => {
        expect(filterStaffForServices(staff, links, ['cut']).map((person) => person.id)).toEqual(['home', 'visitor']);
        expect(filterStaffForServices(staff, links, ['cut', 'color']).map((person) => person.id)).toEqual(['visitor']);
        expect(filterStaffForServices(staff, links, [])).toEqual(staff);
    });

    test('services nobody at the branch performs are hidden; a salon without links keeps them all', () => {
        const services = [{ id: 'cut' }, { id: 'color' }, { id: 'nails' }];
        expect(servicesWithStaff(services, links, [{ id: 'home' }]).map((service) => service.id)).toEqual(['cut']);
        expect(servicesWithStaff(services, [], [{ id: 'home' }])).toEqual(services);
    });

    test('working days are known only from a complete answer for the branch', () => {
        const locations = [
            { staff_id: 'home', branch_id: 'branch-1', date_on: '2026-12-09' },
            { staff_id: 'visitor', branch_id: 'branch-1', date_on: '2026-12-10' },
            { staff_id: 'home', branch_id: 'branch-2', date_on: '2026-12-11' },
        ];
        expect([...(workingDaysOf({ locations, complete: true }, 'branch-1', null) ?? [])]).toEqual(['2026-12-09', '2026-12-10']);
        expect([...(workingDaysOf({ locations, complete: true }, 'branch-1', ['home']) ?? [])]).toEqual(['2026-12-09']);
        expect(workingDaysOf({ locations, complete: false }, 'branch-1', null)).toBeNull();
        expect(workingDaysOf(null, 'branch-1', null)).toBeNull();
        expect(workingDaysOf({ locations, complete: true }, '', null)).toBeNull();
    });

    test('the day strip stops at the booking horizon', () => {
        expect(bookingStripDays('2026-12-30', '2027-01-02', 30)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
        expect(bookingStripDays('2026-12-08', '2027-12-31', 30)).toHaveLength(30);
        expect(bookingStripDays('bad', '2027-01-02', 30)).toEqual([]);
    });
});

describe('booking texts', () => {
    const t = (key: string, fallback?: string) => fallback ?? key;

    test.each([
        ['ru', 'Пн', '7 декабря', 'Пн, 7 декабря'],
        ['ky', 'Дш', '7-декабрь', 'Дш, 7-декабрь'],
        ['en', 'Mon', '7 December', 'Mon, 7 December'],
    ] as const)('a day reads naturally in %s', (locale, weekday, dayMonth, name) => {
        expect(dayParts('2026-12-07', locale)).toEqual({ weekday, day: 7, dayMonth });
        expect(dayName('2026-12-07', locale)).toBe(name);
    });

    test('short months keep short names whole', () => {
        expect(shortMonth('2026-12-07', 'ru')).toBe('дек.');
        expect(shortMonth('2026-05-07', 'ru')).toBe('май');
        expect(shortMonth('2026-12-07', 'en')).toBe('Dec');
    });

    test('the when line uses the business time zone', () => {
        expect(whenLine('2026-12-07', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z', 'Asia/Bishkek', 'ru')).toBe('Пн, 7 декабря • 15:00–16:00');
    });

    test('lengths are minutes, prices a value or a range', () => {
        expect(durationLabel(90, t)).toBe('90 мин');
        expect(priceLabel(300, 500, t)).toBe('300–500 сом');
        expect(priceLabel(300, 300, t)).toBe('300 сом');
        expect(priceLabel(null, 0, t)).toBeNull();
        expect(servicesSummary(2, 90, 600, 600, (key, fallback) => (key === 'booking.flow.services.few' ? '{count} услуги' : fallback ?? key), 'ru'))
            .toBe('2 услуги · 90 мин · 600 сом');
    });
});
