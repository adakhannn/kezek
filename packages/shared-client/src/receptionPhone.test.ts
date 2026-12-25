import type { PhonePerson, PhoneState } from './reception';
import { phoneInTheWay, phoneRefusalText, watchPhone, type PhoneView } from './receptionPhone';

/** The questions of the phone behind the QR of the tablet: when it asks, when it is silent, and what it knows after a press. */
const person = (over: Partial<PhonePerson> = {}): PhonePerson => ({ name: 'Айгуль', phone: true, team: false, numbers: null, opened: null, queued: null, booking: null, ...over });
type Ready = Extract<PhoneState, { status: 'ready' }>;
const ready = (over: Partial<Ready> = {}): Ready => ({
    status: 'ready', business_name: 'Салон', business_slug: 'salon', branch_name: 'Центр', device_name: 'Планшет', time_zone: 'Asia/Bishkek', queue: true, masters: 2, busy: false, asleep: false, person: person(), ...over,
});
const queued = { entry_id: 'e1', status: 'waiting', business_name: 'Салон', staff_name: 'Азиз', here: true };

const page = (first: PhoneState | null, answer: PhoneState | null = ready()) => {
    const on = { answer, visible: true, asked: 0, views: [] as PhoneView[] };
    /** The answers still on their way, when a test lets them come by hand. */
    const late: Array<(state: PhoneState | null) => void> = [];
    let slow = false;
    const watch = watchPhone({
        first,
        ask: () => {
            on.asked += 1;
            return slow ? new Promise((resolve) => { late.push(resolve); }) : Promise.resolve(on.answer);
        },
        visible: () => on.visible,
        onChange: (view) => on.views.push(view),
    });
    return { on, watch, late, slowly: () => { slow = true; }, now: () => on.views[on.views.length - 1] };
};
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-25T06:00:00Z') }));
afterEach(() => jest.useRealTimers());

it('asks at once when nothing is known yet, and only then', async () => {
    const empty = page(null);
    await pass(0);
    expect(empty.on.asked).toBe(1);
    expect(empty.now()).toEqual({ state: ready(), offline: false, pressed: false, missed: false });
    const known = page(ready());
    await pass(60 * 60_000);
    expect([empty.on.asked, known.on.asked]).toEqual([1, 0]);
});

it('waits for a busy tablet and falls silent when it is free', async () => {
    const { on, now } = page(ready({ busy: true }), ready({ busy: true }));
    await pass(5_000);
    expect(on.asked).toBe(1);
    on.answer = ready();
    await pass(5_000);
    expect(now().state).toEqual(ready());
    await pass(60_000);
    expect(on.asked).toBe(2);
});

it('says that there is no answer, keeps what it knew and goes on asking', async () => {
    const { on, now } = page(ready({ busy: true }), null);
    await pass(5_000);
    expect(now()).toMatchObject({ state: ready({ busy: true }), offline: true });
    on.answer = ready();
    await pass(5_000);
    expect(now()).toMatchObject({ state: ready(), offline: false });
});

describe('after a press', () => {
    it('shows the tablet as opening and asks often', async () => {
        const { on, watch, now } = page(ready());
        on.answer = ready({ person: person({ opened: { as: 'client', shown: true } }) });
        watch.pressed('client');
        expect(now()).toMatchObject({ pressed: true, missed: false, state: ready({ person: person({ opened: { as: 'client', shown: false } }) }) });
        await pass(3_000);
        expect(on.asked).toBe(1);
        expect(now().state).toEqual(on.answer);
    });

    it('an answer to a question from before it is not believed', async () => {
        const { watch, late, slowly, now } = page(ready());
        slowly();
        watch.look();
        watch.pressed('client');
        late[0](ready());
        await pass(0);
        expect(now().state).toEqual(ready({ person: person({ opened: { as: 'client', shown: false } }) }));
    });

    it('a tablet that has shown nothing is missed until the next press; a place or an own «Закрыть» is not', async () => {
        const { on, watch, now } = page(ready());
        watch.pressed('client');
        await pass(3_000);
        expect(now()).toMatchObject({ missed: true });
        on.answer = ready({ person: person({ queued }) });
        watch.pressed('client');
        expect(now()).toMatchObject({ missed: false });
        await pass(3_000);
        expect(now()).toMatchObject({ missed: false, pressed: true, state: on.answer });

        const work = page(ready({ person: person({ team: true }) }), ready({ person: person({ team: true }) }));
        work.watch.pressed('work');
        expect(work.now()).toMatchObject({ pressed: false });
        work.watch.closed();
        await pass(0);
        expect(work.now()).toMatchObject({ missed: false, state: ready({ person: person({ team: true }) }) });
    });
});

describe('nobody is looking', () => {
    it('does not ask while the page is hidden, and asks at once when it is seen again', async () => {
        const { on, watch } = page(ready({ busy: true }), ready({ busy: true }));
        on.visible = false;
        watch.hidden();
        await pass(120_000);
        expect(on.asked).toBe(0);
        on.visible = true;
        watch.seen();
        await pass(0);
        expect(on.asked).toBe(1);
        await pass(5_000);
        expect(on.asked).toBe(2);
    });

    it('stops ten minutes after the last touch, and a touch starts it again', async () => {
        const { on, watch } = page(ready({ busy: true }), ready({ busy: true }));
        await pass(9 * 60_000);
        watch.touched();
        await pass(9 * 60_000);
        const before = on.asked;
        expect(before).toBeGreaterThan(200);
        await pass(30 * 60_000);
        expect(on.asked).toBeLessThan(before + 14);
        const left = on.asked;
        watch.touched();
        await pass(0);
        expect(on.asked).toBe(left + 1);
    });

    it('a page that has gone hears nothing more', async () => {
        const { on, watch, late, slowly } = page(ready({ busy: true }));
        slowly();
        watch.look();
        watch.stop();
        late[0](ready());
        await pass(60_000);
        expect(on.views).toEqual([]);
        expect(on.asked).toBe(1);
    });
});

describe('what is said', () => {
    const t = (key: string) => `[${key}]`;

    it.each([
        ['what the page shows by itself', { code: 'desk_taken', message: 'Планшет занят' }, null],
        ['the words of the server', { code: 'forbidden', message: 'Нельзя' }, 'Нельзя'],
        ['a refusal without words', { code: 'service_unavailable', message: null }, '[queue.desk.failed]'],
        ['no answer', { code: null, message: null }, '[queue.desk.offline]'],
    ])('%s', (_, refusal, text) => {
        expect(phoneRefusalText(refusal, t)).toBe(text);
    });

    it('one reason why the tablet does not open now', () => {
        expect(phoneInTheWay({ busy: true, asleep: true }, true)).toBe('queue.desk.busy');
        expect(phoneInTheWay({ busy: false, asleep: true }, true)).toBe('queue.desk.asleep');
        expect(phoneInTheWay({ busy: false, asleep: false }, true)).toBe('queue.desk.missed');
        expect(phoneInTheWay({ busy: false, asleep: false }, false)).toBeNull();
    });
});
