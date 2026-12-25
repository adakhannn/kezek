/** @jest-environment jsdom */
/** The loop of the tablet that shows the QR (docs/RECEPTION_DESK.md): when it asks, when the code changes, and which screen it shows. */
import { createDoor, type DoorQuestion } from '@/app/reception/door';
import type { DeskAnswer } from '@/app/reception/deskApi';
import type { DoorAnswer, DoorOpening, VisitPlace } from '@/lib/reception/doorTypes';

const START = Date.parse('2026-12-25T04:00:00Z');
const CLIENT: DoorOpening = { as: 'client', id: 'visit-1', name: 'Айгуль', locale: 'ky' };
const WORK: DoorOpening = { as: 'work', id: 'work-1', name: 'Азиз', locale: 'ru' };
const PLACE: VisitPlace = { staff_name: 'Азиз', status: 'waiting', eta_start: null, people_ahead: 1, booked_ahead: 0, told_by: null };
const closed = { place: PLACE, locale: 'ky' as const };

/** What the server knows: the tablet asks it, a test changes it. */
let server: { opened: DoorOpening | null; renew: boolean; seen: number | null; moved: boolean; fails: number | null };
let codes: number;
let asked: Array<DoorQuestion & { at: number }>;
let visible: DocumentVisibilityState;
const answer = async (question: DoorQuestion): Promise<DeskAnswer<DoorAnswer>> => {
    asked.push({ ...question, at: (Date.now() - START) / 1000 });
    if (server.fails !== null) return { ok: false, status: server.fails, code: null, message: null, details: null };
    if (server.moved && !question.code) return { ok: true, data: { moved: true } };
    if (question.code) { codes += 1; server.renew = false; server.moved = false; }
    return { ok: true, data: {
        moved: false, opened: server.opened && server.opened.id !== question.showing ? server.opened : null, over: question.showing !== null && server.opened?.id !== question.showing,
        renew: server.renew, seen: server.seen, code: question.code ? { code: `CODE${codes}`, number: 10 + codes } : null,
    } };
};
const pass = (seconds: number) => jest.advanceTimersByTimeAsync(seconds * 1000);
const times = () => asked.map(({ at }) => Math.round(at));
const refused = jest.fn();
let stop: () => void;
async function started(ask = answer) {
    const door = createDoor(ask);
    stop = door.start(refused);
    await pass(0);
    return door;
}

beforeEach(() => {
    jest.useFakeTimers({ now: START });
    refused.mockReset();
    server = { opened: null, renew: false, seen: null, moved: false, fails: null };
    codes = 0;
    asked = [];
    visible = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible });
});
afterEach(() => { stop(); jest.useRealTimers(); });

describe('the code', () => {
    it('is asked for at once and shown; after that the tablet only asks whether somebody has come', async () => {
        const door = await started();
        expect(door.view()).toEqual({ code: { code: 'CODE1', number: 11 }, opened: null, left: null, moved: false, offline: false });
        await pass(20);
        expect(asked.map(({ code }) => code)).toEqual([true, false, false, false]);
        expect(times()).toEqual([0, 6, 12, 18]);
    });

    it('is new every five minutes', async () => {
        const door = await started();
        await pass(299);
        expect(door.view().code?.code).toBe('CODE1');
        await pass(12);
        expect(door.view().code?.code).toBe('CODE2');
    });

    it('waits for a phone that has just looked at it, but never longer than ten minutes', async () => {
        const door = await started();
        await pass(280);
        server.seen = 5;
        await pass(120);
        expect(door.view().code?.code).toBe('CODE1');
        // The phone is gone for two minutes.
        server.seen = 125;
        await pass(3);
        expect(door.view().code?.code).toBe('CODE2');
        server.seen = 1;
        await pass(590);
        expect(door.view().code?.code).toBe('CODE2');
        await pass(12);
        expect(door.view().code?.code).toBe('CODE3');
    });

    it('is changed at once when the server asks for it: somebody has guessed the number wrong', async () => {
        const door = await started();
        server.renew = true;
        await pass(7);
        expect(door.view().code?.code).toBe('CODE2');
        expect(asked).toHaveLength(3);
    });
});

describe('the pace', () => {
    it('is two seconds while a phone is near, and slower again five minutes later', async () => {
        await started();
        server.seen = 0;
        await pass(6);
        asked = [];
        await pass(10);
        expect(asked).toHaveLength(5);
        server.seen = 301;
        await pass(2);
        asked = [];
        await pass(12);
        expect(asked).toHaveLength(2);
    });

    it('is ten seconds while nobody works, and a touch asks at once', async () => {
        const door = await started();
        door.rest(true);
        await pass(6);
        asked = [];
        await pass(9);
        expect(asked).toHaveLength(0);
        door.touch();
        await pass(0);
        expect(asked).toMatchObject([{ active: true }]);
        await pass(10);
        expect(asked).toMatchObject([{ active: true }, { active: false }]);
    });

    it('stands still while the page is hidden, and asks the moment it is looked at again', async () => {
        await started();
        visible = 'hidden';
        await pass(60);
        expect(asked).toHaveLength(1);
        visible = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(0);
        expect(asked).toHaveLength(2);
    });
});

describe('the screens', () => {
    it('opens what a phone has opened and tells the server so at once', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        expect(door.view().opened).toEqual(CLIENT);
        await pass(0.01);
        expect(asked.slice(-1)).toMatchObject([{ showing: 'visit-1', code: false }]);
        expect(times().slice(-2)).toEqual([6, 6]);
        asked = [];
        await pass(10);
        expect(asked).toHaveLength(5);
    });

    it('the work screen is asked about four times a minute', async () => {
        const door = await started();
        server.opened = WORK;
        await pass(6);
        expect(door.view().opened).toEqual(WORK);
        asked = [];
        await pass(60);
        expect(asked).toHaveLength(4);
    });

    it('closes the screen that was closed on the phone or by its term, and says which one it was', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        server.opened = null;
        await pass(2);
        expect(door.view()).toMatchObject({ opened: null, left: { closed: 'client' } });
        door.forget();
        expect(door.view().left).toBeNull();
    });

    it('the next person takes the place of the one before', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        server.opened = { ...CLIENT, id: 'visit-2', name: 'Нурия' };
        await pass(2);
        expect(door.view()).toMatchObject({ opened: { id: 'visit-2' }, left: null });
    });

    it('a place that is being taken ends the screen on the server, and the page still shows the place', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        door.hold('visit-1');
        server.opened = null;
        await pass(4);
        // The answer to «Встать в очередь» is still on its way.
        expect(door.view().opened).toEqual(CLIENT);
        door.hold(null);
        door.leave('visit-1', closed);
        await pass(0);
        expect(door.view()).toMatchObject({ opened: null, left: closed });
    });

    it('a screen the page has closed is not opened again while the word about it travels', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        door.leave('visit-1', null);
        await pass(4);
        expect(door.view()).toMatchObject({ opened: null, left: null });
        // The same person has pressed the button on the phone again: that is another screen.
        server.opened = { ...CLIENT, id: 'visit-2' };
        await pass(2);
        expect(door.view().opened?.id).toBe('visit-2');
    });

    it('a late word of a screen that is gone changes nothing', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        server.opened = { ...CLIENT, id: 'visit-2' };
        await pass(2);
        door.leave('visit-1', { closed: 'client' });
        expect(door.view().opened?.id).toBe('visit-2');
    });
});

describe('trouble', () => {
    it('without a connection the QR goes after 20 seconds, because nobody would be let in, and comes back by itself', async () => {
        const door = await started();
        server.fails = 0;
        await pass(18);
        expect(door.view()).toMatchObject({ offline: false, code: { code: 'CODE1' } });
        await pass(8);
        expect(door.view()).toMatchObject({ offline: true, code: null });
        server.fails = null;
        await pass(6);
        expect(door.view()).toMatchObject({ offline: false, code: { code: 'CODE1' } });
        expect(refused).not.toHaveBeenCalled();
    });

    it('an open screen stays while there is no connection', async () => {
        const door = await started();
        server.opened = CLIENT;
        await pass(6);
        server.fails = 0;
        await pass(30);
        expect(door.view()).toMatchObject({ offline: true, opened: CLIENT });
    });

    it.each([401, 403, 404, 503])('a refusal of the tablet itself (%d) is passed on: the session says why', async (status) => {
        await started();
        server.fails = status;
        await pass(6);
        expect(refused).toHaveBeenCalled();
    });

    it('another window has become the door: this one asks nothing until somebody takes it back', async () => {
        const door = await started();
        server.moved = true;
        await pass(6);
        expect(door.view()).toMatchObject({ moved: true, code: null });
        asked = [];
        await pass(60);
        expect(asked).toHaveLength(0);
        door.takeBack();
        await pass(0);
        expect(door.view()).toMatchObject({ moved: false, code: { code: 'CODE2' } });
    });

    it('a touch that went out with a lost question goes with the next one', async () => {
        const door = await started();
        door.touch();
        server.fails = 0;
        await pass(6);
        server.fails = null;
        await pass(2);
        expect(asked.slice(-2)).toMatchObject([{ active: true }, { active: true }]);
    });

    it('stops with the page', async () => {
        await started();
        stop();
        asked = [];
        await pass(60);
        expect(asked).toHaveLength(0);
    });
});
