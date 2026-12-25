import { nextPhoneAsk, phonePerson, type DeskScreen, type PhoneState } from './reception';

/** The two presses of the phone (POST /api/queue/desk): the name and the number go along only when the profile has none. */
export type PhonePress = { as: 'client'; name?: string; phone?: string } | { as: 'work'; number: number };
/** Why the tablet has not opened. Both are null when no answer has come. */
export type PhoneRefusal = { code: string | null; message: string | null };

/** The page itself shows these as soon as it has read the state again. */
const SEEN_ON_THE_PAGE = new Set(['desk_qr_old', 'desk_taken', 'desk_asleep', 'desk_off', 'walk_in_already_queued', 'walk_in_disabled', 'auth']);
/** What to say about a refusal; null: the page shows it by itself. */
export function phoneRefusalText(refusal: PhoneRefusal, t: (key: string) => string): string | null {
    if (refusal.code && SEEN_ON_THE_PAGE.has(refusal.code)) return null;
    return refusal.message ?? t(refusal.code ? 'queue.desk.failed' : 'queue.desk.offline');
}

/** What stands in the way of the tablet right now; it goes away by itself, the page keeps asking. */
export function phoneInTheWay(state: { busy: boolean; asleep: boolean }, missed: boolean): 'queue.desk.busy' | 'queue.desk.asleep' | 'queue.desk.missed' | null {
    if (state.busy) return 'queue.desk.busy';
    if (state.asleep) return 'queue.desk.asleep';
    return missed ? 'queue.desk.missed' : null;
}

/** Nobody has touched the page for so long: it stops asking until somebody does. */
const LEFT_ALONE_MS = 10 * 60_000;

/** What the phone behind the QR knows: the last answer of the server and what has happened on the page itself. */
export type PhoneView = {
    state: PhoneState | null;
    /** The last question has got no answer. */
    offline: boolean;
    /** «Продолжить на планшете» has been pressed here. */
    pressed: boolean;
    /** The tablet has not shown what was opened. */
    missed: boolean;
};

export type PhoneWatch = {
    /** Asks now, whatever the pause is. */
    look: () => void;
    /** The tablet is opening after a press. */
    pressed: (as: DeskScreen) => void;
    /** The screen on the tablet has been closed from here. */
    closed: () => void;
    /** Somebody touches the page. */
    touched: () => void;
    /** The page is on the screen again, or the network is back. */
    seen: () => void;
    hidden: () => void;
    stop: () => void;
};

/**
 * The questions of the phone of whoever stands at the tablet (docs/RECEPTION_DESK.md), the same on the site and in the app. It asks only while somebody waits for
 * an answer (the tablet is opening, is busy, or the place is about to appear) and the page is on the screen. `first`: what is known already; without it the first
 * question goes at once. `ask`: null when no answer has come.
 */
export function watchPhone({ first, ask, visible, onChange }: {
    first: PhoneState | null; ask: () => Promise<PhoneState | null>; visible: () => boolean; onChange: (view: PhoneView) => void;
}): PhoneWatch {
    let view: PhoneView = { state: first, offline: false, pressed: false, missed: false };
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** An answer to a question from before a press knows nothing about it. */
    let turn = 0;
    let pressedAt: number | null = null;
    let touchedAt = Date.now();

    const show = (change: Partial<PhoneView>) => {
        view = { ...view, ...change };
        onChange(view);
    };
    const alone = () => Date.now() - touchedAt > LEFT_ALONE_MS;

    const plan = () => {
        clearTimeout(timer);
        const pause = nextPhoneAsk(view.state, view.offline, pressedAt === null ? null : Date.now() - pressedAt);
        if (stopped || pause === null || !visible() || alone()) return;
        timer = setTimeout(() => void look(), pause);
    };
    const look = async () => {
        turn += 1;
        const mine = turn;
        clearTimeout(timer);
        const state = await ask();
        if (stopped || mine !== turn) return;
        if (state) {
            const [before, now] = [phonePerson(view.state), phonePerson(state)];
            const missed = !!before?.opened && !before.opened.shown && !!now && !now.opened && !now.queued;
            show({ state, offline: false, missed: missed || view.missed });
        } else show({ offline: true });
        plan();
    };
    /** The screen on the tablet as this page knows it before the server says so. */
    const withOpened = (opened: { as: DeskScreen; shown: boolean } | null): PhoneState | null => (
        view.state?.status === 'ready' && view.state.person ? { ...view.state, person: { ...view.state.person, opened } } : view.state
    );

    if (first) plan();
    else timer = setTimeout(() => void look(), 0);

    return {
        look: () => void look(),
        pressed: (as) => {
            turn += 1;
            pressedAt = Date.now();
            touchedAt = pressedAt;
            show({ state: withOpened({ as, shown: false }), pressed: as === 'client', missed: false });
            plan();
        },
        closed: () => {
            show({ state: withOpened(null) });
            void look();
        },
        touched: () => {
            const wasAlone = alone();
            touchedAt = Date.now();
            if (wasAlone) void look();
        },
        seen: () => {
            touchedAt = Date.now();
            void look();
        },
        hidden: () => clearTimeout(timer),
        stop: () => {
            stopped = true;
            clearTimeout(timer);
        },
    };
}
