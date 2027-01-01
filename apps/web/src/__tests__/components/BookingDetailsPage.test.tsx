/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';

import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const refresh = jest.fn();
jest.mock('next/navigation', () => ({
    useRouter: () => ({ refresh, replace: jest.fn() }),
    usePathname: () => '/booking/b-1',
}));
jest.mock('@/app/cabinet/components/RescheduleDialog', () => ({
    __esModule: true,
    default: ({ booking }: { booking: { durationMin: number; timeZone: string } }) => (
        <div data-testid="reschedule-dialog">{booking.durationMin}:{booking.timeZone}</div>
    ),
}));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({
    __esModule: true,
    default: ({ existingReview }: { existingReview: { rating: number } | null }) => (
        <div data-testid="review-dialog">{existingReview ? existingReview.rating : 'new'}</div>
    ),
}));

const dictionaries = { ru, ky, en } as const;
type Locale = keyof typeof dictionaries;

function setLanguage(locale: Locale) {
    const dictionary = dictionaries[locale] as Record<string, string>;
    jest.mocked(useLanguage).mockReturnValue({
        locale,
        t: (key: string, fallback?: string) => dictionary[key] ?? ru[key as keyof typeof ru] ?? fallback ?? key,
    } as ReturnType<typeof useLanguage>);
}

const NOW = new Date('2026-11-26T06:00:00Z');
// Fri 27 Nov 2026, 10:00–11:00 in Bishkek.
const FUTURE = { startAt: new Date('2026-11-27T04:00:00Z'), endAt: new Date('2026-11-27T05:00:00Z') };
// Started an hour ago and not over yet.
const STARTED = { startAt: new Date('2026-11-26T05:00:00Z'), endAt: new Date('2026-11-26T07:00:00Z') };
const IDS = { bizId: 'biz-1', branchId: 'branch-1', staffId: 'staff-1' };

function renderDetails(props: Partial<ComponentProps<typeof BookingLayoutClient>> = {}) {
    return render(
        <BookingLayoutClient
            bookingId="b-1"
            services={[{ id: 'svc-1', name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut', duration_min: 60, price_from: 500, price_to: 800 }]}
            masterName="Айгуль"
            status="confirmed"
            branch={{ name: 'Филиал Центр', address: 'ул. Ленина, 1', lat: 42.87, lon: 74.6 }}
            viewer="client"
            salonName="Салон Ак"
            salonSlug="salon-ak"
            phone="+996 555 123 456"
            whatsapp="+996 700 111 222"
            ids={IDS}
            {...FUTURE}
            {...props}
        />,
    );
}

beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    setLanguage('ru');
    refresh.mockReset();
});
afterEach(() => jest.useRealTimers());

test('the wish: «Ваше пожелание» for the client, «Пожелание клиента» for the team, no row without one', () => {
    const client = renderDetails({ clientNote: 'Длинные волосы' });
    expect(screen.getByTestId('booking-details-note').textContent).toBe('Ваше пожеланиеДлинные волосы');
    client.unmount();
    const team = renderDetails({ clientNote: 'Длинные волосы', viewer: 'staff' });
    expect(screen.getByTestId('booking-details-note').textContent).toBe('Пожелание клиентаДлинные волосы');
    team.unmount();
    renderDetails();
    expect(screen.queryByTestId('booking-details-note')).toBeNull();
});

test('the team reads who comes, with the phone; the client and the guest have no such row', () => {
    const clientCard = { bizId: 'biz-1', clientId: null, clientPhone: '+996555000001', clientName: 'Айда' };
    const team = renderDetails({ viewer: 'staff', clientCard });
    expect(screen.getByTestId('booking-details-client').textContent).toBe('КлиентАйда+996 555 000 001');
    expect(screen.getByRole('link', { name: '+996 555 000 001' }).getAttribute('href')).toBe('tel:+996555000001');
    // One tap reaches the client, not the salon itself.
    const quick = within(screen.getByRole('navigation', { name: 'Связаться с клиентом' }));
    expect(quick.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['tel:+996555000001', 'https://wa.me/996555000001']);
    expect(screen.getByRole('button', { name: 'Открыть карточку клиента: Айда' })).toBeTruthy();
    team.unmount();
    const unnamed = renderDetails({ viewer: 'staff', clientCard: { ...clientCard, clientName: ' ', clientPhone: null } });
    expect(screen.queryByTestId('booking-details-client')).toBeNull();
    expect(screen.queryByTestId('booking-quick-actions')).toBeNull();
    unnamed.unmount();
    renderDetails({ viewer: 'client', clientCard });
    expect(screen.queryByTestId('booking-details-client')).toBeNull();
});

describe('a cancelled booking (docs/BOOKING_CANCELLATION.md)', () => {
    const byBusiness = { by: 'business', reason_code: 'master_unavailable', reason_text: null } as const;

    test('the client and the guest read that the salon cancelled, why, and can book again', () => {
        const client = renderDetails({ status: 'cancelled', cancellation: byBusiness });
        expect(screen.getByTestId('booking-track-end').textContent).toBe('Салон отменил записьПричина: Мастер не сможет принять');
        expect(screen.getByText('Повторить запись')).toBeTruthy();
        client.unmount();
        renderDetails({ status: 'cancelled', viewer: 'guest', cancellation: { by: 'business', reason_code: 'other', reason_text: 'Отключили воду <b>' } });
        expect(screen.getByTestId('booking-cancel-reason').textContent).toBe('Причина: Отключили воду <b>');
        expect(screen.getByTestId('booking-guest-again').getAttribute('href')).toBe('/b/salon-ak');
    });

    test('asked by the client, or cancelled by the client: no reason line', () => {
        const asked = renderDetails({ status: 'cancelled', cancellation: { by: 'business', reason_code: 'client_asked', reason_text: null } });
        expect(screen.getByTestId('booking-track-end').textContent).toBe('Запись отменена по вашей просьбе. Если вы не просили, напишите салону.');
        asked.unmount();
        renderDetails({ status: 'cancelled', cancellation: { by: 'client', reason_code: null, reason_text: null } });
        expect(screen.getByTestId('booking-track-end').textContent).toBe('Запись отменена');
    });

    test('the team reads the history: who, how and why; the client never does', () => {
        const history = { created_at: '2026-11-25T04:00:00Z', events: [
            { id: 'e-1', at: '2026-11-25T05:00:00Z', kind: 'moved', actor_role: 'client', actor_name: null, via: 'client', reason_code: null, reason_text: null, old_start_at: '2026-11-26T04:00:00Z', new_start_at: '2026-11-27T04:00:00Z' },
            { id: 'e-2', at: '2026-11-25T06:00:00Z', kind: 'cancelled', actor_role: 'owner', actor_name: 'Айбек', via: 'cabinet', reason_code: null, reason_text: null },
        ] } as never;
        const team = renderDetails({ status: 'cancelled', viewer: 'staff', cancellation: byBusiness, history });
        expect(screen.getByTestId('booking-track-end').textContent).toBe('Запись отменена');
        const events = screen.getAllByTestId('booking-history-event').map((event) => event.textContent);
        expect(events[0]).toContain('Запись перенесена');
        expect(events[0]).toContain('→');
        expect(events[1]).toContain('Айбек, владелец · причина не указана');
        team.unmount();
        renderDetails({ status: 'cancelled', cancellation: byBusiness, history });
        expect(screen.queryByTestId('booking-history')).toBeNull();
    });
});

describe('a visit from the live queue (docs/WALK_IN_QUEUE.md §11)', () => {
    test('while it is ahead the client follows and leaves it in «Моя очередь»: nothing to move, cancel or put in a calendar', () => {
        renderDetails({ walkIn: true });
        expect(screen.getByTestId('booking-my-queue').getAttribute('href')).toBe('/cabinet/queue');
        expect(screen.getByTestId('booking-walk-in').textContent).toBe(ru['queue.workspace.title']);
        expect(document.body.textContent).toContain(ru['queue.client.visit.hint']);
        expect(screen.queryByText(ru['booking.status.confirmed'])).toBeNull();
        for (const name of [/Перенести/, /Отменить/, /календар/i]) {
            expect(screen.queryByRole('button', { name })).toBeNull();
            expect(screen.queryByRole('link', { name })).toBeNull();
        }
    });

    test('its time has come and nobody has called yet: still «Моя очередь», not «запись началась»', () => {
        renderDetails({ walkIn: true, ...STARTED });
        expect(screen.getByTestId('booking-my-queue')).toBeTruthy();
    });

    test('a place that is over says it was a place, not a cancelled booking', () => {
        const left = renderDetails({ walkIn: true, status: 'cancelled', cancellation: { by: 'client', reason_code: null, reason_text: null } });
        expect(screen.getByTestId('booking-track-end').textContent).toContain(ru['queue.client.closed.clientLeft']);
        expect(screen.queryByTestId('booking-my-queue')).toBeNull();
        left.unmount();
        renderDetails({ walkIn: true, status: 'cancelled', cancellation: { by: 'business', reason_code: null, reason_text: null } });
        expect(screen.getByTestId('booking-track-end').textContent).toContain(ru['queue.client.closed.other']);
    });

    test('the team sees the status with the label beside it', () => {
        renderDetails({ walkIn: true, viewer: 'staff' });
        expect(screen.getByTestId('booking-walk-in').textContent).toBe(ru['queue.workspace.title']);
        expect(screen.getAllByText(ru['booking.status.confirmed']).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('booking-my-queue')).toBeNull();
    });
});

describe('a booking the business moved (docs/BOOKING_CANCELLATION.md)', () => {
    const move = {
        old_start_at: '2026-11-26T09:00:00Z', old_end_at: '2026-11-26T10:00:00Z', start_at: '2026-11-27T04:00:00Z', end_at: '2026-11-27T05:00:00Z',
        staff_changed: true, old_staff_name: 'Бермет', new_staff_name: 'Айгуль', reason_code: 'other', reason_text: 'Ремонт зала',
    } as const;
    afterEach(() => { delete (global as { fetch?: unknown }).fetch; });

    test('the client sees was and is, why, and refuses in one tap', async () => {
        const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
        global.fetch = fetchMock as never;
        renderDetails({ move });
        const card = screen.getByTestId('booking-moved');
        expect(card.textContent).toContain('Салон перенёс запись');
        expect(screen.getByTestId('booking-moved-time').textContent).toMatch(/15:00 → .*10:00/);
        expect(card.textContent).toContain('Бермет → Айгуль');
        expect(card.textContent).toContain('Причина: Ремонт зала');
        fireEvent.click(screen.getByText('Не подходит, отменить запись'));
        await act(async () => undefined);
        expect(fetchMock.mock.calls).toEqual([['/api/bookings/b-1/cancel', { method: 'POST' }]]);
        expect(refresh).toHaveBeenCalled();
    });

    test('another master only; asked by the client; the guest is told whom to call; the team reads its history instead', () => {
        const master = renderDetails({ move: { ...move, old_start_at: move.start_at, old_end_at: move.end_at } });
        expect(screen.getByTestId('booking-moved').textContent).toContain('Вас примет другой мастер');
        expect(screen.queryByTestId('booking-moved-time')).toBeNull();
        master.unmount();
        const asked = renderDetails({ move: { ...move, reason_code: 'client_asked', reason_text: null } });
        expect(screen.getByTestId('booking-moved').textContent).toContain('Запись изменена по вашей просьбе');
        expect(screen.getByTestId('booking-moved').textContent).not.toContain('Причина');
        asked.unmount();
        const guest = renderDetails({ move, viewer: 'guest', guestMayCancel: true });
        expect(screen.getByTestId('booking-moved').textContent).toContain('Отмените запись и выберите другое время');
        expect(screen.queryByTestId('booking-moved-refuse')).toBeNull();
        guest.unmount();
        renderDetails({ move, viewer: 'staff' });
        expect(screen.queryByTestId('booking-moved')).toBeNull();
    });
});

describe('booking details page (client design §4.5)', () => {
    test('titles the page «Запись», shows the hero and no booking id', () => {
        const { container } = renderDetails();
        expect(screen.getByRole('heading', { level: 1, name: 'Запись' })).toBeTruthy();
        expect(screen.getByTestId('booking-hero-date').textContent).toBe('Пт, 27 ноября');
        expect(screen.getByTestId('booking-hero-time').textContent).toBe('10:00–11:00');
        expect(screen.getByTestId('booking-hero-services').textContent).toBe('Стрижка');
        expect(screen.getByTestId('booking-hero-meta').textContent).toBe('60 мин · 500–800 сом');
        expect(within(screen.getByTestId('booking-hero')).getByText(ru['booking.status.confirmed'])).toBeTruthy();
        expect(container.textContent).not.toMatch(/Бронь|ID:|#[0-9a-f]{6}/);
    });

    test('quick actions: directions to the branch, a call and WhatsApp, each to its own number', () => {
        renderDetails();
        const quick = screen.getByTestId('booking-quick-actions');
        const links = within(quick).getAllByRole('link');
        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            'https://www.google.com/maps/dir/?api=1&destination=42.87%2C74.6',
            'tel:+996555123456',
            'https://wa.me/996700111222',
        ]);
        expect(links[0].getAttribute('target')).toBe('_blank');
    });

    test('no quick actions without a place or a phone', () => {
        renderDetails({ branch: null, phone: null, whatsapp: null, viewer: 'guest' });
        expect(screen.queryByTestId('booking-quick-actions')).toBeNull();
        expect(screen.queryByText(ru['booking.details.branch'])).toBeNull();
    });

    test('the status track marks pending and confirmed; cancelled and no-show get one line', () => {
        const { rerender } = renderDetails();
        const track = screen.getByTestId('booking-track');
        expect(within(track).getAllByRole('listitem')).toHaveLength(3);
        expect(within(track).getByText(ru['booking.visit.track.confirmed']).closest('li')?.getAttribute('aria-current')).toBe('step');

        rerender(<BookingLayoutClient bookingId="b-1" services={null} masterName="Айгуль" status="cancelled" viewer="client" {...FUTURE} />);
        expect(screen.queryByTestId('booking-track')).toBeNull();
        expect(screen.getByTestId('booking-track-end').textContent).toBe(ru['booking.visit.track.cancelled']);

        rerender(<BookingLayoutClient bookingId="b-1" services={null} masterName="Айгуль" status="no_show" viewer="client" {...FUTURE} />);
        expect(screen.getByTestId('booking-track-end').textContent).toBe(ru['booking.visit.track.noShow']);
    });

    test('details: salon links to its page, master with avatar, branch address opens the map', () => {
        renderDetails();
        expect(screen.getByRole('link', { name: 'Салон Ак' }).getAttribute('href')).toBe('/b/salon-ak');
        expect(within(screen.getByTestId('booking-details-master')).getByText('Айгуль')).toBeTruthy();
        const address = within(screen.getByTestId('booking-details-branch')).getByRole('link');
        expect(address.getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=42.87%2C74.6');
    });

    test('the client reschedules and cancels a future booking here; cancel asks first', async () => {
        jest.useRealTimers();
        jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'queueMicrotask', 'setImmediate', 'nextTick'] });
        const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
        global.fetch = fetchMock as unknown as typeof fetch;
        renderDetails();

        fireEvent.click(screen.getByRole('button', { name: ru['booking.visit.reschedule'] }));
        expect(screen.getByTestId('reschedule-dialog').textContent).toBe('60:Asia/Bishkek');

        fireEvent.click(screen.getByTestId('booking-cancel'));
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText(ru['booking.visit.cancelTitle'])).toBeTruthy();
        expect(within(dialog).getByText(ru['booking.visit.cancelMessage'])).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(within(dialog).getByRole('button', { name: ru['booking.visit.cancel'] }));
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(fetchMock).toHaveBeenCalledWith('/api/bookings/b-1/cancel', { method: 'POST' });
    });

    test('a failed cancel says so and keeps the booking', async () => {
        jest.useRealTimers();
        global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ ok: false }) }) as unknown as typeof fetch;
        renderDetails({ startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) });
        fireEvent.click(screen.getByTestId('booking-cancel'));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ru['booking.visit.cancel'] }));
        expect((await screen.findByRole('alert')).textContent).toBe(ru['booking.visit.cancelError']);
        expect(refresh).not.toHaveBeenCalled();
    });

    test('«Не отменять» keeps the booking without a cancellation request', () => {
        const fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;
        renderDetails();
        fireEvent.click(screen.getByTestId('booking-cancel'));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ru['booking.visit.cancelKeep'] }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('a pending booking is cancelled but not rescheduled by the client', () => {
        renderDetails({ status: 'hold' });
        expect(screen.getByTestId('booking-cancel')).toBeTruthy();
        expect(screen.queryByRole('button', { name: ru['booking.visit.reschedule'] })).toBeNull();
    });

    test('a booking with a promotion is rescheduled by the business', () => {
        renderDetails({ promotionApplied: { promotion_type: 'first_visit_discount', promotion_title: 'Скидка новичкам', discount_percent: 20 } });
        expect(screen.getByTestId('booking-details-hint').textContent).toBe(ru['booking.details.benefitRescheduleNotice']);
        expect(screen.queryByRole('button', { name: ru['booking.visit.reschedule'] })).toBeNull();
        expect(screen.getByTestId('booking-cancel')).toBeTruthy();
        expect(screen.getByText(/Акция: Скидка новичкам — 20%/)).toBeTruthy();
    });

    test('a started booking says only the business can change it and offers no actions', () => {
        renderDetails(STARTED);
        expect(screen.getByTestId('booking-details-hint').textContent).toBe(ru['booking.details.startedNotice']);
        expect(screen.queryByTestId('booking-manage')).toBeNull();
        expect(screen.queryByTestId('booking-calendar')).toBeNull();
    });

    test('an upcoming visit goes into the calendar of the client', () => {
        renderDetails();
        expect(within(screen.getByTestId('booking-manage')).getByTestId('booking-calendar').getAttribute('href')).toBe('/api/bookings/b-1/calendar');
    });

    test('a completed visit offers a review and «Записаться снова» with the same master and services', () => {
        renderDetails({ status: 'paid' });
        expect(screen.queryByTestId('booking-manage')).toBeNull();
        fireEvent.click(screen.getByTestId('booking-review-open'));
        expect(screen.getByTestId('review-dialog').textContent).toBe('new');
        const again = screen.getByTestId('booking-book-again').getAttribute('href') ?? '';
        expect(again).toMatch(/^\/b\/salon-ak\/booking\?/);
        expect(again).toContain('step=4');
        expect(again).toContain('staff=staff-1');
    });

    test('a reviewed visit edits the review', () => {
        renderDetails({ status: 'paid', review: { id: 'r-1', rating: 4, comment: null } });
        expect(screen.getByTestId('booking-review-open').textContent).toBe(ru['booking.visit.reviewEdit']);
    });

    test('a cancelled booking does not send staff to change it', () => {
        renderDetails({ viewer: 'staff', status: 'cancelled' });
        expect(screen.queryByText(ru['booking.visit.staffView'])).toBeNull();
    });

    test('staff reading the booking get the staff notice, no actions, and go home', () => {
        renderDetails({ viewer: 'staff' });
        expect(screen.getByTestId('booking-details-hint').textContent).toBe(ru['booking.visit.staffView']);
        expect(screen.queryByTestId('booking-manage')).toBeNull();
        expect(screen.getByRole('link', { name: ru['booking.goHome'] }).getAttribute('href')).toBe('/');
    });

    test('the team goes back to its list of bookings, from the top of the page', () => {
        renderDetails({ viewer: 'staff', teamList: '/dashboard/bookings' });
        expect(screen.getByRole('link', { name: 'Записи' }).getAttribute('href')).toBe('/dashboard/bookings');
        expect(screen.queryByRole('link', { name: ru['booking.goHome'] })).toBeNull();
    });

    test('a guest cancels an upcoming booking here, and moves it with the salon (W-024)', () => {
        renderDetails({ viewer: 'guest', guestMayCancel: true });
        expect(screen.getByTestId('booking-guest-cancel')).toBeTruthy();
        expect(screen.getByTestId('booking-details-hint').textContent).toBe(ru['booking.contactHint']);
    });

    test.each([['started', STARTED], ['cancelled', { status: 'cancelled' as const }], ['finished', { status: 'paid' as const }]])('a %s booking has no button for a guest', (_name, props) => {
        renderDetails({ viewer: 'guest', guestMayCancel: true, ...props });
        expect(screen.queryByTestId('booking-guest-cancel')).toBeNull();
    });

    test('a link to the booking of an account changes nothing: its owner signs in', () => {
        renderDetails({ viewer: 'guest' });
        expect(screen.queryByTestId('booking-guest-cancel')).toBeNull();
        expect(screen.getByTestId('booking-details-hint').textContent).toBe(ru['booking.contactHintAccount']);
        expect(screen.queryByTestId('booking-manage')).toBeNull();
        expect(screen.queryByRole('link', { name: 'Мои записи' })).toBeNull();
    });

    test('right after the booking flow «Вы записаны» stands in for the hero, the services stay in the details', () => {
        renderDetails({ created: true });
        expect(screen.getByRole('heading', { level: 1, name: ru['booking.success.title'] })).toBeTruthy();
        expect(screen.queryByTestId('booking-hero')).toBeNull();
        expect(screen.getByTestId('booking-details-services').textContent).toContain('Стрижка');
    });

    // docs/BUGS.md B-040: this page is all a guest has.
    test('a guest who just booked saves the booking first; there is no «Открыть запись»', () => {
        renderDetails({ viewer: 'guest', status: 'hold', created: true });
        expect(screen.getByText(ru['booking.success.pendingGuest'])).toBeTruthy();
        expect(screen.queryByTestId('booking-success-open')).toBeNull();
        const keep = screen.getByTestId('guest-keep');
        expect(within(keep).getByRole('heading').textContent).toBe(ru['booking.keep.title']);
        expect(within(keep).getByTestId('booking-calendar').getAttribute('href')).toBe('/api/bookings/b-1/calendar');
        expect(keep.compareDocumentPosition(screen.getByTestId('booking-details')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Whom to call and where to come.
        expect(within(screen.getByTestId('booking-quick-actions')).getAllByRole('link')).toHaveLength(3);
        expect(screen.getByRole('link', { name: 'Салон Ак' })).toBeTruthy();
        expect(screen.getByRole('link', { name: ru['booking.goHome'] })).toBeTruthy();
    });

    test('a guest who comes back sees the booking first, then how to save it; nothing to save once it started or was cancelled', () => {
        const upcoming = renderDetails({ viewer: 'guest' });
        expect(screen.getByTestId('booking-details').compareDocumentPosition(screen.getByTestId('guest-keep')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        upcoming.unmount();
        const started = renderDetails({ viewer: 'guest', ...STARTED });
        expect(screen.queryByTestId('guest-keep')).toBeNull();
        started.unmount();
        renderDetails({ viewer: 'guest', status: 'cancelled' });
        expect(screen.queryByTestId('guest-keep')).toBeNull();
    });

    test('the link of «Вы записаны» opened after a cancellation says the booking is cancelled', () => {
        renderDetails({ viewer: 'guest', status: 'cancelled', created: true });
        expect(screen.queryByTestId('booking-success')).toBeNull();
        expect(screen.getByTestId('booking-track-end')).toBeTruthy();
    });

    test.each([
        ['ky', 'Жм, 27-ноябрь', 'Менин жазылууларым', 'Маршрут'],
        ['en', 'Fri, 27 November', 'My bookings', 'Directions'],
    ] as const)('%s: the same page in the visitor language', (locale, date, back, directions) => {
        setLanguage(locale);
        renderDetails();
        expect(screen.getByRole('heading', { level: 1, name: dictionaries[locale]['booking.title'] })).toBeTruthy();
        expect(screen.getByTestId('booking-hero-date').textContent).toBe(date);
        expect(screen.getByRole('link', { name: back })).toBeTruthy();
        expect(within(screen.getByTestId('booking-quick-actions')).getByText(directions)).toBeTruthy();
    });
});
