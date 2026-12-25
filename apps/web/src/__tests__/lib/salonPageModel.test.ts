import { ru } from '@/app/_components/i18n/dictionaries';
import {
    canCombine,
    chooseTimeHref,
    defaultBranchId,
    groupServicesBySpecialty,
    listedServices,
    mapServicesToBranch,
    mastersFor,
    openingState,
    parseSalonParams,
    selectionTotals,
    validSelection,
    type SelectionRules,
} from '@/app/b/[slug]/salon/salonModel';
import { nearestWhen, openingText, panelDayTitle, panelNoneLine } from '@/app/b/[slug]/salon/salonText';
import { branchAvailabilityOf, salonAvailabilityUrl } from '@/app/b/[slug]/salon/useSalonAvailability';

const t = (key: string) => (ru as Record<string, string>)[key] ?? key;

const services = [
    { id: 'cut-a', name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 700, branch_id: 'a', specialty: 'hair' },
    { id: 'beard-a', name_ru: 'Борода', duration_min: 20, price_from: 300, price_to: null, branch_id: 'a', specialty: 'barber' },
    { id: 'nails-a', name_ru: 'Маникюр', duration_min: 60, price_from: 900, price_to: 900, branch_id: 'a', specialty: 'nails' },
    { id: 'tea-a', name_ru: 'Чай', duration_min: 5, price_from: null, price_to: null, branch_id: 'a', specialty: null },
    { id: 'cut-b', name_ru: 'стрижка ', duration_min: 30, price_from: 500, price_to: 700, branch_id: 'b', specialty: 'hair' },
];
const staff = [
    { id: 'm1', branch_id: 'a' },
    { id: 'm2', branch_id: 'a' },
    { id: 'm3', branch_id: 'b' },
];
const links = [
    { service_id: 'cut-a', staff_id: 'm1' },
    { service_id: 'beard-a', staff_id: 'm1' },
    { service_id: 'nails-a', staff_id: 'm2' },
    { service_id: 'cut-b', staff_id: 'm3' },
];
const rulesAt = (overrides: Partial<SelectionRules> = {}): SelectionRules => ({
    links,
    staffAtBranch: staff.filter((person) => person.branch_id === 'a'),
    staffId: null,
    ...overrides,
});

describe('salon page params', () => {
    test('reads branch, specialty, day, master and repeated services', () => {
        expect(parseSalonParams({ branch: 'a', s: 'barber', d: '2026-12-14', staff: 'm1', service: ['x', ' y ', 'x'] })).toEqual({
            branch: 'a', specialty: 'barber', day: '2026-12-14', staff: 'm1', services: ['x', 'y'],
        });
        expect(parseSalonParams({ s: 'other' }).specialty).toBeNull();
        expect(parseSalonParams({ s: 'nonsense', service: 'one' })).toMatchObject({ specialty: null, services: ['one'] });
    });

    test('opens on the link branch, else the first branch by name with a bookable service, else the first by name', () => {
        const branches = [{ id: 'z', name: 'Юг' }, { id: 'c', name: 'Центр' }];
        expect(defaultBranchId(branches, 'z')).toBe('z');
        expect(defaultBranchId(branches, 'missing')).toBe('c');
        expect(defaultBranchId([], null)).toBeNull();
        // Центр comes first by name but has nothing to book: the page opens on Юг.
        expect(defaultBranchId(branches, null, 'ru', [{ branch_id: 'z' }])).toBe('z');
        expect(defaultBranchId(branches, 'c', 'ru', [{ branch_id: 'z' }])).toBe('c');
        expect(defaultBranchId(branches, null, 'ru', [{ branch_id: 'c' }, { branch_id: 'z' }])).toBe('c');
        expect(defaultBranchId(branches, null, 'ru', [])).toBe('c');
    });
});

describe('services', () => {
    test('a branch switch keeps the services that exist there (same name_ru)', () => {
        expect(mapServicesToBranch(['cut-a', 'beard-a'], services, 'b')).toEqual(['cut-b']);
        expect(mapServicesToBranch(['cut-b'], services, 'a')).toEqual(['cut-a']);
    });

    test('groups by specialty in the tile order, the link specialty first, «Другое» last', () => {
        const groups = groupServicesBySpecialty(services.filter((service) => service.branch_id === 'a'), null);
        expect(groups.map((group) => group.key)).toEqual(['hair', 'barber', 'nails', 'other']);
        expect(groupServicesBySpecialty(services.filter((service) => service.branch_id === 'a'), 'nails').map((group) => group.key))
            .toEqual(['nails', 'hair', 'barber', 'other']);
    });

    test('lists only services someone at the branch performs; everything while links load', () => {
        const withOrphan = [...services, { id: 'orphan', name_ru: 'Никто', duration_min: 10, branch_id: 'a', specialty: null }];
        expect(listedServices(withOrphan, 'a', rulesAt()).map((service) => service.id)).not.toContain('orphan');
        expect(listedServices(withOrphan, 'a', rulesAt({ links: null })).map((service) => service.id)).toContain('orphan');
        expect(listedServices(withOrphan, 'a', rulesAt({ staffId: 'm2' })).map((service) => service.id)).toEqual(['nails-a']);
    });

    test('a service joins the choice only when one master does all of them', () => {
        const rules = rulesAt();
        expect(canCombine('beard-a', ['cut-a'], rules)).toBe(true);
        expect(canCombine('nails-a', ['cut-a'], rules)).toBe(false);
        expect(canCombine('cut-a', ['cut-a'], rules)).toBe(true);
        expect(canCombine('nails-a', ['cut-a'], rulesAt({ links: [] }))).toBe(true);
        expect(mastersFor(['cut-a', 'beard-a'], rules).map((person) => person.id)).toEqual(['m1']);
    });

    test('a link that preticks services no master can do together keeps the longest combinable prefix', () => {
        expect(validSelection(['cut-a', 'nails-a', 'beard-a'], ['cut-a', 'nails-a', 'beard-a'], rulesAt())).toEqual(['cut-a', 'beard-a']);
        expect(validSelection(['cut-b', 'cut-a'], ['cut-a'], rulesAt())).toEqual(['cut-a']);
    });

    test('sums prices and durations like the flow summary', () => {
        expect(selectionTotals([services[0], services[1]])).toEqual({ from: 800, to: 700, duration: 50 });
    });
});

describe('«Выбрать время»', () => {
    test('passes branch, services, the master (none = any) and the day to «Время»', () => {
        expect(chooseTimeHref({ slug: 's', branchId: 'a', serviceIds: ['x', 'y'], staffId: null, day: '2026-12-14' }))
            .toBe('/b/s/booking?branch=a&service=x&service=y&day=2026-12-14');
        expect(chooseTimeHref({ slug: 's', branchId: 'a', serviceIds: ['x'], staffId: 'm1', day: null }))
            .toBe('/b/s/booking?branch=a&service=x&staff=m1');
    });
});

describe('opening line', () => {
    // Monday 2026-12-14 in Asia/Bishkek (UTC+6).
    const at = (time: string) => new Date(`2026-12-14T${time}:00+06:00`);
    const hours = { 1: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }], 2: [{ start: '10:00', end: '18:00' }] };

    test.each([
        ['08:00', { kind: 'opensAt', at: '09:00' }],
        ['10:30', { kind: 'open', until: '13:00' }],
        ['13:30', { kind: 'opensAt', at: '14:00' }],
        ['19:59', { kind: 'open', until: '20:00' }],
        ['21:00', { kind: 'opensTomorrow', at: '10:00' }],
    ])('at %s', (time, expected) => {
        expect(openingState(hours, 'Asia/Bishkek', at(time))).toEqual(expected);
    });

    test('a day without hours is «выходной»; no hours at all say nothing', () => {
        expect(openingState({ 2: [{ start: '10:00', end: '18:00' }] }, 'Asia/Bishkek', at('12:00'))).toEqual({ kind: 'closedToday' });
        expect(openingState({ 1: [{ start: '09:00', end: '10:00' }] }, 'Asia/Bishkek', at('12:00'))).toEqual({ kind: 'closed' });
        expect(openingState({}, 'Asia/Bishkek', at('12:00'))).toBeNull();
        expect(openingState(undefined, 'Asia/Bishkek', at('12:00'))).toBeNull();
    });

    test('round the clock today', () => {
        const allDay = { 1: [{ start: '00:00', end: '23:59' }], 2: [{ start: '10:00', end: '18:00' }] };
        expect(openingState(allDay, 'Asia/Bishkek', at('23:30'))).toEqual({ kind: 'allDay' });
        expect(openingText({ kind: 'allDay' }, t)).toBe('Сегодня круглосуточно');
    });

    test('words', () => {
        expect(openingText({ kind: 'open', until: '20:00' }, t)).toBe('Открыто до 20:00');
        expect(openingText({ kind: 'opensAt', at: '09:00' }, t)).toBe('Закрыто · откроется в 09:00');
        expect(openingText({ kind: 'opensTomorrow', at: '09:00' }, t)).toBe('Закрыто · откроется завтра в 09:00');
        expect(openingText({ kind: 'closedToday' }, t)).toBe('Сегодня выходной');
    });
});

describe('panel words', () => {
    const today = '2026-12-14';
    const now = new Date('2026-12-14T06:00:00Z');

    test('day title and the «no free time» line', () => {
        expect(panelDayTitle(today, today, 'ru', t, now)).toBe('Сегодня');
        expect(panelDayTitle('2026-12-15', today, 'ru', t, now)).toBe('Завтра');
        expect(panelDayTitle('2026-12-18', today, 'ru', t, now)).toBe('Пт, 18 дек.');
        expect(panelNoneLine(today, today, 'ru', t, now)).toBe('Сегодня мест нет');
        expect(panelNoneLine('2026-12-18', today, 'ru', t, now)).toBe('Пт, 18 дек. мест нет');
    });

    test('nearest time in the business zone', () => {
        expect(nearestWhen('2026-12-15', '2026-12-15T04:00:00Z', 'Asia/Bishkek', today, 'ru', t, now)).toBe('завтра 10:00');
        expect(nearestWhen('2026-12-18', '2026-12-18T04:00:00Z', 'Asia/Bishkek', today, 'ru', t, now)).toBe('пт, 18 дек. 10:00');
    });
});

describe('panel request', () => {
    test('one branch, sorted services (one CDN key), the master; audience only without services', () => {
        const base = { slug: 'salon', branchId: 'a', day: '2026-12-14', staffId: null, audience: 'men' };
        expect(salonAvailabilityUrl({ ...base, serviceIds: [] }))
            .toBe('/api/public/availability?slug=salon&day=2026-12-14&branch=a&audience=men');
        expect(salonAvailabilityUrl({ ...base, serviceIds: ['y', 'x'], staffId: 'm1' }))
            .toBe('/api/public/availability?slug=salon&day=2026-12-14&branch=a&service=x&service=y&staff=m1');
    });

    test('a failed or missing branch is an error, never «мест нет»', () => {
        const ok = { branchId: 'a', status: 'ok' as const, hours: [], window: { start: '09:00', end: '21:00' }, cellMin: 30, mask: '1', freeCount: 1, nearest: null };
        const body = { day: '2026-12-14', generatedAt: '', businesses: [{ bizId: 'b', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null, branches: [ok] }] };
        expect(branchAvailabilityOf(body, 'a')).toMatchObject({ kind: 'ok', tz: 'Asia/Bishkek', day: '2026-12-14' });
        expect(branchAvailabilityOf(body, 'other')).toEqual({ kind: 'error' });
        expect(branchAvailabilityOf({ ...body, businesses: [{ ...body.businesses[0], branches: [{ branchId: 'a', status: 'unavailable', hours: [], window: ok.window }] }] }, 'a'))
            .toEqual({ kind: 'error' });
        expect(branchAvailabilityOf(undefined, 'a')).toEqual({ kind: 'error' });
    });
});
