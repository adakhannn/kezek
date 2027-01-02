import {
    claimLines, dayScale, dayTotals, hadDay, masterCounts, masterFree, masterNow, masterRibbon, masterShift, masterWays, nextPhoneAsk, phoneScreen, receptionDuration,
    type DeskDay, type DeskDayMaster, type DeskNow, type PhonePerson, type PhoneState,
} from './reception';

/** The page behind the QR of the tablet: what it shows to whom, and how often it asks. */
const person = (over: Partial<PhonePerson> = {}): PhonePerson => ({ name: 'Айгуль', phone: true, team: false, numbers: null, opened: null, queued: null, booking: null, ...over });
type Ready = Extract<PhoneState, { status: 'ready' }>;
const ready = (over: Partial<Ready> = {}): Ready => ({
    status: 'ready', business_name: 'Салон', business_slug: 'salon', branch_name: 'Центр', device_name: 'Планшет', time_zone: 'Asia/Bishkek', queue: true, masters: 2, busy: false, asleep: false, person: person(), ...over,
});
const queued = { entry_id: 'e1', status: 'waiting', business_name: 'Салон', staff_name: 'Азиз', here: true };
const booking = { start_at: '2026-12-25T09:00:00Z', staff_name: 'Эльмира' };

describe('what the phone shows', () => {
    it.each<[string, PhoneState | null, boolean, string]>([
        ['nothing is known yet', null, false, 'loading'],
        ['a code older than half an hour', { status: 'old' }, false, 'old'],
        ['a tablet nobody uses any more', { status: 'off' }, false, 'off'],
        ['a new person', ready({ person: null }), false, 'signIn'],
        ['a new person, and nobody takes clients today', ready({ person: null, masters: 0 }), false, 'closed'],
        ['a new person where the queue is off', ready({ person: null, queue: false }), false, 'closed'],
        ['somebody who is signed in', ready(), false, 'continue'],
        ['a busy tablet: the button waits on the same screen', ready({ busy: true }), false, 'continue'],
        ['nobody takes clients today', ready({ masters: 0 }), false, 'closed'],
        ['a place in the queue already', ready({ person: person({ queued }) }), false, 'queued'],
        ['a booking for today', ready({ person: person({ booking }) }), false, 'booked'],
        ['a booking for today, and the queue anyway', ready({ person: person({ booking }) }), true, 'continue'],
        ['a booking for today where nobody takes clients: the booking is the news', ready({ masters: 0, person: person({ booking }) }), true, 'booked'],
        ['the team', ready({ person: person({ team: true, numbers: [47, 12, 80] }) }), false, 'work'],
        ['the team where the queue is off', ready({ queue: false, person: person({ team: true }) }), false, 'work'],
        ['somebody of the team who wants the queue', ready({ person: person({ team: true }) }), true, 'continue'],
        ['the tablet is opening', ready({ person: person({ opened: { as: 'client', shown: false } }) }), false, 'opening'],
        ['the tablet is open', ready({ person: person({ opened: { as: 'client', shown: true } }) }), false, 'open'],
        ['the work screen is opening', ready({ person: person({ team: true, opened: { as: 'work', shown: false } }) }), false, 'workOpening'],
        ['the work screen is open, also for somebody who waits in the queue', ready({ person: person({ team: true, queued, opened: { as: 'work', shown: true } }) }), true, 'workOpen'],
    ])('%s', (_name, state, wantsQueue, screen) => {
        expect(phoneScreen(state, wantsQueue)).toBe(screen);
    });
});

describe('how soon it asks again', () => {
    it.each<[string, PhoneState | null, boolean, number | null, number | null]>([
        ['nothing has been read', null, false, null, 5_000],
        ['the last question failed', ready(), true, null, 5_000],
        ['nothing to wait for', ready(), false, null, null],
        ['nobody is signed in', ready({ person: null, busy: true }), false, null, null],
        ['an old code', { status: 'old' }, false, 1_000, null],
        ['a busy tablet', ready({ busy: true }), false, null, 5_000],
        ['a silent tablet', ready({ asleep: true }), false, null, 5_000],
        ['the tablet is opening', ready({ person: person({ opened: { as: 'client', shown: false } }) }), false, 1_000, 3_000],
        ['the person is choosing a master', ready({ person: person({ opened: { as: 'client', shown: true } }) }), false, 60_000, 6_000],
        ['the screen has just closed: the place is about to appear', ready(), false, 10_000, 3_000],
        ['the screen closed long ago', ready(), false, 40_000, null],
    ])('%s', (_name, state, failed, sincePress, pause) => {
        expect(nextPhoneAsk(state, failed, sincePress)).toBe(pause);
    });
});

/** The day of the owner. The words are the keys with what goes into them. */
describe('the day of a master', () => {
    const t = (key: string) => `${key.replace('receptionDay.', '')}{name}{time}{count}{free}{work}{list}{closed}{said}`;
    const clean = (text: string | null | undefined) => text?.replace(/\{\w+\}/g, '') ?? null;
    const none = { served: 0, unmarked: 0, ahead: 0, waiting: 0, no_show: 0, left: 0, removed: 0, expired: 0, ways: { online: 0, phone: 0, tablet: 0, master: 0, team: 0 } };
    const at = (time: string) => `2026-12-25T${time}:00Z`;
    const master = (over: Partial<DeskDayMaster> = {}): DeskDayMaster => ({
        id: 's1', name: 'Азиз', shift: 'open', shift_opened_at: at('03:05'), shift_closed_at: null, work: [{ start_at: at('03:00'), end_at: at('12:00') }], visits: [], gaps: [], work_min: 0, free_min: 0, now: null, counts: none, ...over,
    });
    const day = (over: Partial<DeskDay> = {}): DeskDay => ({ day: '2026-12-25', today: '2026-12-25', time_zone: 'Asia/Bishkek', at: at('06:00'), shifts: true, queue: true, staff: [], claims: [], ...over });
    const said = (now: DeskNow | null, over: Partial<DeskDayMaster> = {}, on = day()) => {
        const told = masterNow(master({ now, ...over }), on, t);
        return told && [told.tone, clean(told.text), clean(told.more), told.noShift];
    };
    const [hour, minute] = ['hours', 'minutes'];

    it.each<[string, DeskNow | null, Partial<DeskDayMaster>, unknown]>([
        ['another day', null, {}, null],
        ['a client of the queue', { state: 'queue', since: at('04:50'), client_name: 'Айгуль' }, {}, ['busy', `state.queueАйгуль${hour}1 ${minute}10`, null, false]],
        ['a client without a name, just now', { state: 'queue', since: at('06:00'), client_name: ' ' }, {}, ['busy', `state.queueNoName${minute}1`, null, false]],
        ['a client who was called', { state: 'called', since: at('05:55'), client_name: null }, {}, ['busy', `state.calledNoName${minute}5`, null, false]],
        ['a client who booked', { state: 'booking', since: at('05:30'), until: at('06:30'), client_name: 'Нурия' }, {}, ['busy', 'state.bookingНурия12:30', null, false]],
        ['nobody, a booking ahead', { state: 'free', since: at('05:20'), until: at('08:00') }, {}, ['free', `state.free${minute}40`, 'state.next14:00', false]],
        ['nobody, and nothing is known of before', { state: 'free', since: null, until: null }, {}, ['free', 'state.freeNow', null, false]],
        ['the shift is not open', { state: 'free', since: at('05:20'), until: null }, { shift: null }, ['free', `state.free${minute}40`, null, true]],
        ['with a client of their other business', { state: 'elsewhere', until: at('07:00') }, {}, ['away', 'state.elsewhere13:00', null, false]],
        ['a break', { state: 'break', until: at('07:00') }, { shift: null }, ['away', 'state.break13:00', null, false]],
        ['a break without an end', { state: 'break', until: null }, {}, ['away', 'state.breakNow', null, false]],
        ['before the day', { state: 'before', until: at('08:00') }, { shift: null }, ['away', 'state.before14:00', null, false]],
        ['the hours are over', { state: 'over', since: at('05:00') }, {}, ['away', 'state.over11:00', null, false]],
        ['the shift is closed', { state: 'over', since: at('05:00') }, { shift: 'closed' }, ['away', 'state.closed11:00', null, false]],
        ['no hours today', { state: 'off' }, {}, ['away', 'state.off', null, false]],
    ])('now: %s', (_name, now, over, expected) => { expect(said(now, over)).toEqual(expected); });

    it('without shifts nobody is told that one is not open', () => {
        expect(said({ state: 'free', since: at('05:20') }, { shift: null }, day({ shifts: false }))).toEqual(['free', `state.free${minute}40`, null, false]);
        expect([masterShift(master({ shift_opened_at: null }), day({ shifts: false }), t), masterShift(master({ shift_opened_at: null }), day(), t), masterShift(master({ shift_opened_at: null, work: [] }), day(), t)].map(clean)).toEqual([null, 'noShift', null]);
        expect([masterShift(master(), day(), t), masterShift(master({ shift_closed_at: at('12:10') }), day(), t)].map(clean)).toEqual(['shiftSince09:05', 'shift09:05–18:10']);
    });

    it('counts what there is; «приняты» is always said', () => {
        expect(masterCounts(none, t).map(({ text }) => clean(text))).toEqual(['count.served0']);
        expect(masterCounts({ ...none, served: 2, ahead: 1, no_show: 3 }, t).map(({ key }) => key)).toEqual(['served', 'ahead', 'no_show']);
        expect([masterWays(none, t), clean(masterWays({ ...none, ways: { ...none.ways, tablet: 2, team: 1 } }, t))]).toEqual([null, 'waysway.tablet2, way.team1']);
    });

    it('the time without clients, with its longer stretches', () => {
        expect(masterFree(master(), 'Asia/Bishkek', t)).toBeNull();
        expect(clean(masterFree(master({ work_min: 480, free_min: 0 }), 'Asia/Bishkek', t))).toBe(`free${minute}0${hour}8`);
        expect(clean(masterFree(master({ work_min: 480, free_min: 75, gaps: [{ start_at: at('04:00'), end_at: at('05:00') }] }), 'Asia/Bishkek', t))).toBe(`free${hour}1 ${minute}15${hour}8: 10:00–11:00`);
        expect([0, 59.6, 60, 135].map((minutes) => clean(receptionDuration(minutes, t)))).toEqual([`${minute}0`, `${hour}1`, `${hour}1`, `${hour}2 ${minute}15`]);
    });

    it('the line of today ends now: an hour that has not come is not «без клиентов»', () => {
        const staff = [
            master({ visits: [{ start_at: at('05:30'), end_at: at('06:30'), queue: false }, { start_at: at('08:00'), end_at: at('09:00'), queue: false }] }), master({ id: 's2', work: [{ start_at: at('04:15'), end_at: at('12:00') }] }),
        ];
        const now = day({ staff });
        const scale = dayScale(now)!;
        expect([scale.start, scale.end]).toEqual([Date.parse(at('03:00')), Date.parse(at('06:00'))]);
        expect(masterRibbon(staff[0], now, scale)).toEqual({ work: [{ left: 0, width: 100, text: '09:00–12:00' }], visits: [{ left: 83.33, width: 16.67, text: '11:30–12:00' }] });
        const past = day({ staff, today: '2026-12-26' });
        expect(dayScale(past)).toEqual({ start: Date.parse(at('03:00')), end: Date.parse(at('12:00')) });
        expect(masterRibbon(staff[0], past, dayScale(past))?.visits.map(({ text }) => text)).toEqual(['11:30–12:30', '14:00–15:00']);
        expect([dayScale(day()), dayScale(day({ at: at('02:00'), staff }))]).toEqual([null, null]);
        // Somebody who begins later has no line yet, and a day without a scale has none at all.
        expect([masterRibbon(master({ work: [{ start_at: at('08:00'), end_at: at('12:00') }], visits: [] }), now, scale), masterRibbon(staff[0], now, null)]).toEqual([null, null]);
    });

    it('who has a card of the day, and the totals', () => {
        const idle = master({ work: [], shift_opened_at: null });
        expect([hadDay(idle), hadDay({ ...idle, counts: { ...none, left: 1 } }), hadDay({ ...idle, shift_opened_at: at('03:00') }), hadDay(master({ shift_opened_at: null }))]).toEqual([false, true, true, true]);
        const counts = { ...none, served: 2, no_show: 1, ways: { ...none.ways, tablet: 1 } };
        expect(dayTotals(day({ staff: [master({ counts, work_min: 60, free_min: 20 }), master({ counts, work_min: 30, free_min: 30 })] }))).toEqual({ served: 4, tablet: 2, missed: 2, free_min: 50, work_min: 90 });
    });

    it('what does not agree', () => {
        const claim = { entry_id: 'e1', status: 'skipped' as const, closed_at: at('05:20'), said_at: at('05:31'), staff_name: 'Азиз', tablet: true, called: true, client_name: 'Айгуль' };
        const lines = (over: Partial<typeof claim> | object = {}) => Object.values(claimLines({ ...claim, ...over }, 'Asia/Bishkek', t, 'ru')).map(clean);
        expect(lines()).toEqual(['Айгуль · claim.masterАзиз', 'claim.skipped11:2011:31']);
        expect(lines({ status: 'removed', called: false, client_name: null, staff_name: null })).toEqual(['claim.noName', 'claim.removed11:2011:31 claim.notCalled']);
    });
});
