import { oneAtATime, onComeback, type DeskAnswer, type Why } from './deskApi';

import type { DoorAnswer, DoorCode, DoorOpening, VisitPlace } from '@/lib/reception/doorTypes';

/**
 * The door of the tablet (docs/RECEPTION_DESK.md): asks the server every few seconds whether somebody has opened the tablet from their phone, shows what was
 * opened, and keeps the code of the QR fresh. The next question is set only after the answer, so a slow connection never piles them up.
 */
export type DoorQuestion = { code: boolean; showing: string | null; active: boolean };
/** What the person before is still told; whoever opens the tablet next takes its place. */
export type DoorLeft = { place: VisitPlace; locale: DoorOpening['locale'] } | { closed: DoorOpening['as'] };
export type DoorView = {
    /** The QR and the number. Null: none yet, or no connection: a QR that opens nothing is not shown. */
    code: DoorCode | null;
    /** The screen somebody has opened from their phone. */
    opened: DoorOpening | null;
    left: DoorLeft | null;
    /** Another window shows the QR of this tablet now. */
    moved: boolean;
    /** The server has not answered for a while. */
    offline: boolean;
};

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** Somebody is at the tablet or comes back to it with a phone; nobody is; the salon is closed; the team works, and only the end of that has to be noticed. */
const PACE = { near: 2 * SECOND, idle: 6 * SECOND, night: 10 * SECOND, work: 15 * SECOND };
const NEAR_MS = 5 * MINUTE;
/** A new code every five minutes, later while a phone is looking at this one: whoever has read it presses the button in peace. */
const CODE_MS = 5 * MINUTE;
const CODE_LAST_MS = 10 * MINUTE;
const PRESSING_MS = 2 * MINUTE;
const OFFLINE_MS = 20 * SECOND;
/** The word that a screen is closed may reach the server after the next question, or be said again (openScreen): for so long the page does not open the same one again. */
const LEAVING_MS = 15 * SECOND;
/** The tablet itself is refused, or the site has changed under the page: the session says what it is. */
const REFUSED: ReadonlySet<number> = new Set([401, 403, 404, 503]);

export type Door = ReturnType<typeof createDoor>;

export function createDoor(ask: (question: DoorQuestion, signal: AbortSignal) => Promise<DeskAnswer<DoorAnswer>>) {
    let view: DoorView = { code: null, opened: null, left: null, moved: false, offline: false };
    const listeners = new Set<() => void>();
    const asks = oneAtATime();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let refused: () => void = () => undefined;
    /** The code on the page and when it was asked for; the last time a phone looked at one; whether the server wants another. */
    let shown: { code: DoorCode; at: number } | null = null;
    let seenAt: number | null = null;
    let renew = false;
    let touched = false;
    let night = false;
    let held: string | null = null;
    let gone: { id: string; at: number } | null = null;
    let answeredAt = Date.now();

    const since = (at: number | null) => at === null ? Infinity : Date.now() - at;
    function set(next: Partial<DoorView>) {
        view = { ...view, ...next };
        listeners.forEach((listener) => listener());
    }
    const wantsCode = () => !view.opened && (!shown || renew || since(shown.at) >= CODE_LAST_MS || (since(shown.at) >= CODE_MS && since(seenAt) >= PRESSING_MS));
    const pace = () => view.opened?.as === 'work' ? PACE.work : view.opened || since(seenAt) < NEAR_MS ? PACE.near : night ? PACE.night : PACE.idle;

    function take(question: DoorQuestion, answer: DoorAnswer, began: number) {
        answeredAt = Date.now();
        if (answer.moved) {
            shown = null;
            return set({ moved: true, code: null, opened: null, left: null, offline: false });
        }
        seenAt = answer.seen === null ? null : answeredAt - answer.seen * SECOND;
        renew = answer.renew;
        if (answer.code) shown = { code: answer.code, at: began };
        const next = answer.opened && answer.opened.id === gone?.id && began - gone.at < LEAVING_MS ? null : answer.opened;
        // Closed from the phone, by its term or by the next person. An answer about a screen the page has left meanwhile says nothing about the one it shows.
        const over = answer.over && view.opened?.id === question.showing && held !== question.showing;
        set({
            opened: next ?? (over ? null : view.opened), left: next ? null : over && view.opened ? { closed: view.opened.as } : view.left,
            code: shown?.code ?? null, offline: false,
        });
    }

    async function look(why: Why = 'tick') {
        clearTimeout(timer);
        // Hidden: nobody sees the QR. The moment the page is looked at again it asks at once.
        if (!running || view.moved || document.visibilityState !== 'visible') return;
        const question = { code: wantsCode(), showing: view.opened?.id ?? null, active: touched };
        const began = Date.now();
        const answer = await asks.ask((signal) => { touched = false; return ask(question, signal); }, why);
        // Not asked, or replaced by a later question: that one goes on.
        if (!answer || !running) return;
        let wait: number;
        if (answer.ok) {
            take(question, answer.data, began);
            // What was opened is confirmed at once, and a page without a good code does not wait for one.
            wait = (view.opened && view.opened.id !== question.showing) || (wantsCode() && !question.code) ? 0 : pace();
        } else {
            touched ||= question.active;
            if (REFUSED.has(answer.status)) refused();
            if (!view.offline && since(answeredAt) >= OFFLINE_MS) set({ offline: true, code: null });
            wait = view.offline ? PACE.idle : PACE.near;
        }
        clearTimeout(timer);
        timer = setTimeout(() => void look(), wait);
    }

    return {
        view: () => view,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        /** `onRefused`: the tablet itself is not let in, or the site has changed under the page. */
        start(onRefused: () => void) {
            running = true;
            refused = onRefused;
            void look('now');
            const forget = onComeback(() => void look('wake'));
            return () => { running = false; clearTimeout(timer); asks.stop(); forget(); };
        },
        /** Somebody has touched the tablet: a client's screen stays, and a tablet that was silent answers the phone again. */
        touch() {
            touched = true;
            if (!view.opened && since(answeredAt) > PACE.near) void look();
        },
        /** Nobody works now: the tablet asks a little less often. */
        rest(on: boolean) { night = on; },
        /** The place in the queue is being taken: that ends the screen on the server, and what the person reads next is in the answer to it. */
        hold(id: string | null) { held = id; },
        /** The page has closed the screen by itself, and tells the person so for a while. */
        leave(id: string, left: DoorLeft | null) {
            if (view.opened?.id !== id) return;
            gone = { id, at: Date.now() };
            set({ opened: null, left });
            void look('now');
        },
        /** The words to the person before have been read, or have stood long enough. */
        forget() { if (view.left) set({ left: null }); },
        /** «Показать здесь»: this window becomes the door again. */
        takeBack() {
            shown = null;
            set({ moved: false });
            void look('now');
        },
    };
}
