/** @jest-environment jsdom */
/**
 * The page behind the QR of the salon's tablet (docs/RECEPTION_DESK.md): a new person signs in, everybody presses one button, and the tablet does the rest. The team
 * chooses the number that stands on the tablet.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import { PhoneClient } from '@/app/q/[code]/PhoneClient';
import type { PhonePerson, PhoneState } from '@/lib/reception/doorTypes';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace, push: jest.fn(), prefetch: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: null } })) } } }));

const CODE = 'ACDEFGHJKM';
const dictionary: Record<string, string> = ru;
const t = (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
const person = (over: Partial<PhonePerson> = {}): PhonePerson => ({ name: 'Айгуль', phone: true, team: false, numbers: null, opened: null, queued: null, booking: null, ...over });
type Ready = Extract<PhoneState, { status: 'ready' }>;
const ready = (over: Partial<Ready> = {}): Ready => ({
    status: 'ready', business_name: 'Салон', business_slug: 'salon', branch_name: 'Центр', device_name: 'У входа', time_zone: 'Asia/Bishkek', queue: true, masters: 2, busy: false, asleep: false, person: person(), ...over,
});
const QUEUED = { entry_id: 'e1', status: 'waiting', business_name: 'Салон', staff_name: 'Азиз', here: true };

type Sent = { method: string; url: string; body: Record<string, unknown> | null };
let sent: Sent[];
/** What the server says to the next questions, the last one again and again; a function decides about a press. */
let state: PhoneState;
let onPress: () => Promise<unknown>;
const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body });
const refused = (status: number, error: string, message = `сервер: ${error}`) => () => reply(status, { ok: false, error, message });
const asked = () => sent.filter(({ method }) => method === 'GET').length;
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const show = async (first: PhoneState | null, signedIn = true) => {
    if (first) state = first;
    const view = render(<PhoneClient code={CODE} first={first} signedIn={signedIn} />);
    await pass(0);
    return view;
};
const page = () => screen.getByTestId('desk-phone');
const button = () => screen.getByTestId<HTMLButtonElement>('desk-phone-continue');
const press = async (id: string) => { fireEvent.click(screen.getByTestId(id)); await pass(0); };

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-25T06:00:00Z') });
    mockReplace.mockReset();
    sent = [];
    onPress = () => reply(200, { ok: true, data: { opened: 'client' } });
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    // jsdom has no AbortSignal.timeout.
    AbortSignal.timeout ??= () => new AbortController().signal;
    global.fetch = jest.fn((url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        sent.push({ method, url: String(url), body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null });
        return method === 'POST' ? onPress() : method === 'DELETE' ? reply(200, { ok: true, data: { closed: true } }) : reply(200, { ok: true, data: state });
    }) as unknown as typeof fetch;
});
afterEach(() => jest.useRealTimers());

describe('a new person', () => {
    it('is told which salon this is, signs in on the phone and comes back here; the tablet does not wait', async () => {
        await show(ready({ person: null }), false);
        expect(page().textContent).toContain('Салон · Центр');
        expect(page().textContent).toContain(t('queue.desk.noWait'));
        expect(screen.getByTestId('desk-phone-sign-in').getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent(`/q/${CODE}`)}`);
        await pass(60_000);
        expect(sent).toEqual([]);
    });

    it('where nobody can join, is offered another time, and the team still finds the way in', async () => {
        await show(ready({ person: null, queue: false }), false);
        expect(screen.getByRole('heading').textContent).toBe(t('queue.desk.closed'));
        expect(screen.getByTestId('desk-phone-book').getAttribute('href')).toBe('/b/salon#services');
        expect(screen.getByTestId('desk-phone-sign-in')).toBeTruthy();
    });

    it('came back too late: scans again, but does not sign in again', async () => {
        await show({ status: 'old' });
        expect(page().textContent).toContain(t('queue.desk.oldText'));
        expect(page().textContent).toContain(t('queue.desk.oldSignedIn'));
    });
});

describe('«Продолжить на планшете»', () => {
    it('opens the tablet with one press, watches it, and goes to the place in the queue', async () => {
        await show(ready());
        expect(screen.getByRole('heading').textContent).toBe('Здравствуйте, Айгуль!');
        await press('desk-phone-continue');
        expect(sent).toEqual([{ method: 'POST', url: '/api/queue/desk', body: { code: CODE, as: 'client' } }]);
        expect(page().dataset.screen).toBe('opening');
        state = ready({ person: person({ opened: { as: 'client', shown: true } }) });
        await pass(3_000);
        expect(page().dataset.screen).toBe('open');
        expect(mockReplace).not.toHaveBeenCalled();
        state = ready({ person: person({ queued: QUEUED }) });
        await pass(6_000);
        expect(mockReplace).toHaveBeenCalledWith('/cabinet/queue?entry=e1');
    });

    it('asks a name and a number of whoever has none, and sends nothing without them', async () => {
        await show(ready({ person: person({ name: null, phone: false }) }));
        await press('desk-phone-continue');
        expect(page().textContent).toContain(t('booking.guest.nameRequired'));
        fireEvent.change(screen.getByTestId('desk-phone-name'), { target: { value: ' Айгуль ' } });
        await press('desk-phone-continue');
        expect(page().textContent).toContain(t('booking.error.clientPhoneRequired'));
        expect(sent).toEqual([]);
        fireEvent.change(screen.getByTestId('desk-phone-number'), { target: { value: '555123456' } });
        await press('desk-phone-continue');
        expect(sent[0].body).toEqual({ code: CODE, as: 'client', name: 'Айгуль', phone: '+996555123456' });
    });

    it('shows a name the server refuses at the field', async () => {
        await show(ready({ person: person({ name: null }) }));
        onPress = refused(400, 'client_name_required', 'Напишите, как вас зовут');
        fireEvent.change(screen.getByTestId('desk-phone-name'), { target: { value: '123' } });
        await press('desk-phone-continue');
        expect(screen.getByTestId('desk-phone-name').getAttribute('aria-invalid')).toBe('true');
        expect(page().textContent).toContain('Напишите, как вас зовут');
    });

    it('waits while somebody else is at the tablet, and comes to life by itself', async () => {
        await show(ready({ busy: true }));
        expect(button().disabled).toBe(true);
        expect(screen.getByTestId('desk-phone-wait').textContent).toContain(t('queue.desk.busy'));
        state = ready();
        await pass(5_000);
        expect(button().disabled).toBe(false);
        const before = asked();
        await pass(60_000);
        expect(asked()).toBe(before);
    });

    it('a tablet somebody else took a moment earlier is said once, by the page itself', async () => {
        await show(ready());
        onPress = refused(409, 'desk_taken');
        state = ready({ busy: true });
        await press('desk-phone-continue');
        expect(screen.queryByTestId('desk-phone-notice')).toBeNull();
        expect(screen.getByTestId('desk-phone-wait').dataset.why).toBe('queue.desk.busy');
    });

    it('a tablet that has shown nothing: touch it and press again', async () => {
        await show(ready());
        await press('desk-phone-continue');
        state = ready({ person: person({ opened: { as: 'client', shown: false } }) });
        await pass(27_000);
        expect(page().dataset.screen).toBe('opening');
        state = ready();
        await pass(3_000);
        expect(screen.getByTestId('desk-phone-wait').dataset.why).toBe('queue.desk.missed');
        expect(button().disabled).toBe(false);
    });

    it('without a network says so; a press whose answer was lost is not repeated by itself', async () => {
        await show(ready());
        onPress = () => Promise.reject(new TypeError('Failed to fetch'));
        await press('desk-phone-continue');
        expect(screen.getByTestId('desk-phone-notice').textContent).toBe(t('queue.desk.offline'));
        expect(sent.filter(({ method }) => method === 'POST')).toHaveLength(1);
        // The question after it finds that the tablet has opened after all.
        state = ready({ person: person({ opened: { as: 'client', shown: true } }) });
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(0);
        expect(page().dataset.screen).toBe('open');
    });

    it('any other refusal is said in the words of the server', async () => {
        await show(ready());
        onPress = refused(403, 'forbidden', 'С этого аккаунта сейчас нельзя встать в очередь');
        await press('desk-phone-continue');
        expect(screen.getByTestId('desk-phone-notice').textContent).toBe('С этого аккаунта сейчас нельзя встать в очередь');
    });

    it('is quiet while the phone is locked, and asks at once when it is looked at again', async () => {
        await show(ready({ person: person({ opened: { as: 'client', shown: true } }) }));
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(120_000);
        expect(asked()).toBe(0);
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(0);
        expect(asked()).toBe(1);
    });

    it('stops asking when nobody has touched the page for ten minutes', async () => {
        await show(ready({ busy: true }));
        await pass(11 * 60_000);
        const before = asked();
        expect(before).toBeLessThanOrEqual(121);
        await pass(5 * 60_000);
        expect(asked()).toBe(before);
        fireEvent.pointerDown(window);
        await pass(0);
        expect(asked()).toBe(before + 1);
    });
});

describe('nothing to do at the tablet', () => {
    it('for whoever is booked today: the time is said, and the queue is only a second choice', async () => {
        await show(ready({ person: person({ booking: { start_at: '2026-12-25T09:00:00Z', staff_name: 'Эльмира' } }) }));
        expect(screen.getByRole('heading').textContent).toBe('Сегодня в 15:00 у вас запись к мастеру Эльмира');
        await press('desk-phone-anyway');
        expect(button()).toBeTruthy();
        expect(sent).toEqual([]);
    });

    it('for whoever is in the queue already: the place, and what to do about a friend without a phone', async () => {
        await show(ready({ person: person({ queued: QUEUED }) }));
        expect(screen.getByRole('heading').textContent).toBe('Вы в очереди к мастеру Азиз');
        expect(page().textContent).toContain(t('queue.desk.two'));
        expect(screen.getByTestId('desk-phone-place').getAttribute('href')).toBe('/cabinet/queue?entry=e1');
        // Not taken from this page just now, so nobody is sent away from it.
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('for whoever waits in another salon: that queue comes first', async () => {
        await show(ready({ person: person({ queued: { ...QUEUED, business_name: 'Другой салон', here: false } }) }));
        expect(screen.getByRole('heading').textContent).toBe('Вы стоите в очереди в другом месте: Другой салон');
    });
});

describe('the team', () => {
    const team = (over: Partial<PhonePerson> = {}) => person({ team: true, numbers: [12, 47, 80], ...over });

    it('chooses the number that stands on the tablet; the number is the button', async () => {
        await show(ready({ person: team() }));
        expect(page().textContent).toContain('Планшет «У входа»');
        expect(page().textContent).toContain(t('queue.desk.workNote'));
        expect(screen.getAllByTestId('desk-phone-number-choice').map(({ textContent }) => textContent)).toEqual(['12', '47', '80']);
        onPress = () => reply(200, { ok: true, data: { opened: 'work' } });
        fireEvent.click(screen.getByRole('button', { name: '47' }));
        await pass(0);
        expect(sent[0].body).toEqual({ code: CODE, as: 'work', number: 47 });
        expect(page().dataset.screen).toBe('workOpening');
        state = ready({ person: team({ opened: { as: 'work', shown: true }, queued: QUEUED }) });
        await pass(3_000);
        expect(page().dataset.screen).toBe('workOpen');
        // A place of their own in the queue does not take them away from it.
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('another number opens nothing, and this QR is over for the team', async () => {
        await show(ready({ person: team() }));
        onPress = refused(403, 'desk_number', 'Это другое число.');
        state = ready({ person: team({ numbers: null }) });
        fireEvent.click(screen.getByRole('button', { name: '12' }));
        await pass(0);
        expect(screen.getByTestId('desk-phone-notice').textContent).toBe('Это другое число.');
        expect(screen.queryAllByTestId('desk-phone-number-choice')).toHaveLength(0);
        expect(screen.queryByTestId('desk-phone-work-old')).toBeNull();
    });

    it('an older QR asks for the new one', async () => {
        await show(ready({ person: team({ numbers: null }) }));
        expect(screen.getByTestId('desk-phone-work-old').textContent).toBe(t('queue.desk.workOld'));
    });

    it('closes the work screen from the phone', async () => {
        await show(ready({ person: team({ opened: { as: 'work', shown: false } }) }));
        state = ready({ person: team() });
        await press('desk-phone-close');
        expect(sent.map(({ method }) => method)).toEqual(['DELETE', 'GET']);
        expect(page().dataset.screen).toBe('work');
        // Closed by the person: nothing has been missed.
        expect(screen.queryByTestId('desk-phone-wait')).toBeNull();
    });

    it('can join the queue like anybody else, and come back to the work screen', async () => {
        await show(ready({ person: team() }));
        await press('desk-phone-queue');
        expect(button()).toBeTruthy();
        await press('desk-phone-work');
        expect(page().dataset.screen).toBe('work');
    });
});

it('a page the server could not fill asks by itself', async () => {
    state = ready();
    await show(null);
    await pass(0);
    expect(page().dataset.screen).toBe('continue');
});
