/**
 * A2 client design (docs/design/CLIENT_DESIGN_DIRECTION.md §4.4, D1): the booking flow frame (ribbon
 * progress, one way back, context line), «Время» with the day strip and grouped slots, «Проверка»
 * with «Изменить», «Вы записаны» and the exit dialog. Nothing here creates a booking: the create
 * call is a mock.
 */
import React, { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';

import BookingCancelButton, { hasBookingChoices } from '../../components/BookingCancelButton';
import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import { supabase } from '../../lib/supabase';
import BookingDoneScreen from '../../screens/booking/BookingDoneScreen';
import BookingStep5Time, { groupSlotsByPartOfDay } from '../../screens/booking/BookingStep5Time';
import BookingStep6Confirm from '../../screens/booking/BookingStep6Confirm';
import { ApiError } from '@shared-client/api';
import { createTestQueryClient } from '../testQueryClient';

// The real booking state, not the shared stub of jest.setup.
jest.unmock('../../contexts/BookingContext');

const mockNav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    popTo: jest.fn(),
    dispatch: jest.fn(),
    reset: jest.fn(),
    goBack: jest.fn(),
    setOptions: jest.fn(),
};
let mockParams: Record<string, unknown> = {};
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => mockFocused,
    useNavigation: () => mockNav,
    useRoute: () => ({ params: mockParams }),
    CommonActions: { reset: (state: unknown) => ({ type: 'RESET', payload: state }) },
}));
const mockToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
const mockConfirm = jest.fn(async (_options: unknown) => true);
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn(async () => ({ data: { id: 'bk-1', status: 'hold' } })) }));

const SERVICES = [
    { id: 'sv-1', name_ru: 'Стрижка', duration_min: 60, price_from: 400, price_to: null, branch_id: 'br-1' },
    { id: 'sv-2', name_ru: 'Борода', duration_min: 30, price_from: 200, price_to: null, branch_id: 'br-1' },
];
jest.mock('../../screens/booking/useBookingStep2Services', () => ({
    useBookingStep2Services: ({ setServices }: { setServices: (services: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setServices(SERVICES), [setServices]);
        return { servicesData: SERVICES, salonSide: null, showAudienceSwitch: false, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
const STAFF = [
    { id: 'st-1', full_name: 'Айгуль', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 },
    { id: 'st-2', full_name: 'Бектур', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 },
];
jest.mock('../../screens/booking/useBookingStep3Staff', () => ({
    useBookingStep3Staff: ({ setStaff }: { setStaff: (staff: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setStaff(STAFF), [setStaff]);
        return { staffData: STAFF, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
let mockSlots: { staff_id: string; branch_id: string; start_at: string; end_at: string }[] = [];
jest.mock('../../screens/booking/useBookingStep5Slots', () => ({
    useBookingStep5Slots: () => ({
        slots: mockSlots, loaded: true, domainErrorMessage: null, isLoading: false, refetch: jest.fn(), showOfflineBanner: false, worksElsewhere: false,
    }),
}));
jest.mock('../../screens/booking/useBookingWorkLocations', () => ({ useBookingWorkLocationsAnswer: () => ({ data: undefined, isLoading: false }) }));
jest.mock('../../screens/booking/useClientDayBookings', () => ({ useClientDayBookings: () => ({ data: 0, isError: false, refetch: jest.fn(), isFetching: false }) }));
let mockSessionUser: { userId: string | null; ready: boolean } = { userId: 'user-1', ready: true };
jest.mock('../../screens/booking/useBookingSessionUser', () => ({ useBookingSessionUser: () => mockSessionUser }));
jest.mock('../../screens/booking/useNearestSlotDay', () => ({ useNearestSlotDay: () => 'idle' }));
let mockCreateSuccess: ((id: string, staffId?: string) => void) | undefined;
let mockCreateError: ((error: Error) => void) | undefined;
let mockCreating = false;
const mockCreate = jest.fn();
jest.mock('../../hooks/useConfirmBooking', () => ({
    useConfirmBooking: (options: { onSuccess?: (id: string, staffId?: string) => void; onError?: (error: Error) => void }) => {
        mockCreateSuccess = options.onSuccess;
        mockCreateError = options.onError;
        return { createBooking: mockCreate, isPending: mockCreating };
    },
}));

const BUSINESS = { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', tz: 'Asia/Bishkek', review_avg: null, review_count: 0 };
const TWO_BRANCHES = [
    { id: 'br-1', name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 12', review_avg: null, review_count: 0 },
    { id: 'br-2', name: 'Юг', address: null, review_avg: null, review_count: 0 },
];

type Seed = {
    branches?: typeof TWO_BRANCHES; branchId?: string; serviceIds?: string[]; staffId?: string; date?: string; slot?: (typeof mockSlots)[number];
    promotions?: Record<string, unknown>[];
};

/** The real booking state seeded as the earlier steps would leave it, then the step under test. */
function Seeded({ seed, children }: { seed: Seed; children: React.ReactNode }) {
    const booking = useBooking();
    const [ready, setReady] = useState(false);
    useEffect(() => {
        booking.hydrateInitialData({ business: BUSINESS, branches: seed.branches ?? TWO_BRANCHES } as never);
        if (seed.branchId) booking.setBranchId(seed.branchId);
        booking.setServices(SERVICES as never);
        booking.setStaff(STAFF as never);
        seed.serviceIds?.forEach(booking.toggleServiceId);
        if (seed.staffId) booking.setStaffId(seed.staffId);
        if (seed.date) booking.setSelectedDate(seed.date);
        if (seed.slot) booking.setSelectedSlot(seed.slot);
        if (seed.promotions) booking.setPromotions(seed.promotions as never);
        setReady(true);
        // Seeded once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return ready ? <>{children}</> : null;
}

function renderStep(step: React.ReactElement, seed: Seed = {}) {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <BookingProvider>
                <Seeded seed={seed}>{step}</Seeded>
            </BookingProvider>
        </QueryClientProvider>,
    );
}

const SLOT_MORNING = { staff_id: 'st-1', branch_id: 'br-1', start_at: '2026-12-09T04:00:00Z', end_at: '2026-12-09T05:00:00Z' }; // 10:00 Bishkek
const SLOT_EVENING = { staff_id: 'st-1', branch_id: 'br-1', start_at: '2026-12-09T12:00:00Z', end_at: '2026-12-09T13:00:00Z' }; // 18:00

// The fixtures are fixed on 9 December 2026 and past days are not bookable: «today» is the morning of
// 8 December. Only Date is faked; timers stay real so the screens' effects and animations run as usual.
const TIMERS = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
    'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
    'setTimeout', 'clearTimeout'] as const;

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-08T03:00:00Z'), doNotFake: [...TIMERS] });
    jest.clearAllMocks();
    mockParams = {};
    mockSlots = [];
    mockSessionUser = { userId: 'user-1', ready: true };
    mockFocused = true;
    mockCreating = false;
});

afterEach(() => jest.useRealTimers());

describe('the frame of a step', () => {
    test('ribbon progress «Шаг 2 из 3: Время», the salon · branch line, no footer «Назад»', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        expect(await screen.findByLabelText('Шаг 2 из 3: Время')).toBeTruthy();
        expect(screen.getByTestId('booking-context')).toBeTruthy();
        expect(screen.getByText(/Low Fade/)).toBeTruthy();
        expect(screen.getByText(' · Центр')).toBeTruthy();
        expect(screen.queryByText('Назад')).toBeNull();
    });

    test('one branch: «Проверка» is 3 of 3 and the context line has no branch', async () => {
        renderStep(<BookingStep6Confirm />, { branches: [TWO_BRANCHES[0]], branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09', slot: SLOT_MORNING });
        expect(await screen.findByLabelText('Шаг 3 из 3: Проверка')).toBeTruthy();
        expect(screen.queryByText(' · Центр')).toBeNull();
    });
});

describe('«Время»', () => {
    test('slots by part of day (business zone)', () => {
        const groups = groupSlotsByPartOfDay([SLOT_MORNING, SLOT_EVENING], 'Asia/Bishkek');
        expect(groups.morning).toEqual([SLOT_MORNING]);
        expect(groups.afternoon).toEqual([]);
        expect(groups.evening).toEqual([SLOT_EVENING]);
    });

    test('no day yet: the first day is selected, not just outlined', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        const today = await screen.findByLabelText(/^Сегодня, /);
        await waitFor(() => expect(today.props.accessibilityState).toEqual(expect.objectContaining({ selected: true })));
    });

    test('grouped slots; choosing one slides up the summary bar «9 дек. • 10:00–11:00» with «Дальше»', async () => {
        mockSlots = [SLOT_MORNING, SLOT_EVENING];
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09' });
        expect(await screen.findByText('Утро')).toBeTruthy();
        expect(screen.getByText('Вечер')).toBeTruthy();
        expect(screen.queryByText('День')).toBeNull();
        expect(screen.queryByTestId('booking-time-summary')).toBeNull();
        fireEvent.press(screen.getByTestId('booking-slot-st-1:2026-12-09T04:00:00Z'));
        expect(screen.getByText(/^9 дек.( 2026)? • 10:00–11:00$/)).toBeTruthy();
        expect(screen.getByText('Стрижка · Айгуль')).toBeTruthy();
        expect(screen.getByText('от 400 сом')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-time-summary-action'));
        expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep6Confirm');
    });

    test('a day without free time says so inline; any master offers the next day', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'any', date: '2026-12-09' });
        expect(await screen.findByText('На этот день мест нет')).toBeTruthy();
        expect(screen.queryByTestId('booking-time-summary')).toBeNull();
    });
});

describe('«Проверка»', () => {
    const seed: Seed = { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09', slot: SLOT_MORNING };
    const signedInBy = (phone: string) => {
        jest.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session: { user: { id: 'user-1', phone } } }, error: null } as never);
    };
    // Who has no number is asked for one as soon as the profile has been read, and «Записаться» then waits for it.
    beforeEach(() => signedInBy('996555000222'));
    /** What is known about the client's number: the profile row and the sign-in number; null = the read failed. */
    const known = (row: Record<string, unknown> | null, accountPhone = '') => {
        signedInBy(accountPhone);
        const query = { select: () => query, eq: () => query, maybeSingle: async () => (row ? { data: row, error: null } : { data: null, error: new Error('down') }) };
        jest.mocked(supabase.from).mockReturnValueOnce(query as never);
    };

    test('when, service, master, where, each with «Изменить»; the price and how it is paid', async () => {
        renderStep(<BookingStep6Confirm />, seed);
        expect(await screen.findByText('Ср, 9 декабря • 10:00–11:00')).toBeTruthy();
        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(screen.getByText('Айгуль')).toBeTruthy();
        expect(screen.getByText('Low Fade · Центр')).toBeTruthy();
        expect(screen.getByText('Стоимость')).toBeTruthy();
        expect(screen.getByText('от 400 сом')).toBeTruthy();
        expect(screen.getByText('Оплата на месте после визита')).toBeTruthy();
        expect(screen.getByText('Отменить или перенести запись можно до начала визита.')).toBeTruthy();

        fireEvent.press(screen.getByLabelText('Изменить: Когда'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time');
        fireEvent.press(screen.getByLabelText('Изменить: Мастер'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time', { sheet: 'master' });
        fireEvent.press(screen.getByLabelText('Изменить: Где'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time', { sheet: 'branch' });
        // Услуга: back to the salon page with the services, master and day.
        fireEvent.press(screen.getByLabelText('Изменить: Услуга'));
        expect(mockNav.popTo).toHaveBeenCalledWith('Business', {
            slug: 'low-fade', previewName: 'Low Fade', branch: 'br-1', service: ['sv-1'], staff: 'st-1', day: '2026-12-09',
        });
    });

    test('a price range says who names the exact sum', async () => {
        const [service] = SERVICES as Array<{ price_to: number | null }>;
        service.price_to = 800;
        try {
            renderStep(<BookingStep6Confirm />, seed);
            expect(await screen.findByText('Оплата на месте после визита. Точную сумму назовёт мастер: она зависит от объёма работы.')).toBeTruthy();
        } finally {
            service.price_to = null;
        }
    });

    test('R9: branch promotions are an info block with their conditions and the rules, not a promise', async () => {
        const promotions = [
            { id: 'p1', branch_id: 'br-1', promotion_type: 'free_after_n_visits', title_ru: null, params: { visit_count: 7 } },
            { id: 'p2', branch_id: 'br-1', promotion_type: 'first_visit_discount', title_ru: 'Новым', params: { discount_percent: 20 } },
            { id: 'p3', branch_id: 'br-2', promotion_type: 'first_visit_discount', title_ru: 'Юг', params: { discount_percent: 5 } },
        ];
        const view = renderStep(<BookingStep6Confirm />, { ...seed, promotions });
        expect(await screen.findByText('Акции филиала')).toBeTruthy();
        expect(screen.getByText([
            '• Каждый 7-й визит в этом филиале — бесплатно\n• Новым — Скидка 20% на первый визит',
            'Скидка учитывается при оплате визита, если выполнены условия. Действует одна акция на визит, только для клиентов с аккаунтом. Оплаченный пакет визитов или более выгодная скидка по карте применяется вместо акции.',
        ].join('\n\n'))).toBeTruthy();
        expect(screen.queryByText(/Юг —/)).toBeNull();
        expect(screen.queryByText(/Войдите, чтобы получить скидку по акции/)).toBeNull();
        view.unmount();

        // N8: a signed-out person sees the same block as on the website, plus the sign-in line.
        mockSessionUser = { userId: null, ready: true };
        renderStep(<BookingStep6Confirm />, { ...seed, promotions });
        expect(await screen.findByText(/Войдите, чтобы получить скидку по акции/)).toBeTruthy();
        expect(screen.queryByText('Отменить или перенести запись можно до начала визита.')).toBeNull();
        expect(screen.getByText(/Действует одна акция на визит[\s\S]*Войдите, чтобы получить скидку по акции$/)).toBeTruthy();
    });

    test('«Другой человек»: the name is required and goes with the booking', async () => {
        renderStep(<BookingStep6Confirm />, seed);
        fireEvent.press(await screen.findByTestId('booking-review-visitor-change'));
        fireEvent.press(screen.getByTestId('booking-book'));
        expect(mockCreate).not.toHaveBeenCalled();
        expect(screen.getByText('Укажите имя буквами, без цифр')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('booking-visitor-name'), ' Айша  эже ');
        fireEvent.press(screen.getByTestId('booking-book'));
        expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ visitor_name: 'Айша эже' }));
        mockCreate.mockClear();
        // «Приду я»: the typed name is not sent.
        fireEvent.press(screen.getByTestId('booking-review-visitor-change'));
        fireEvent.press(screen.getByTestId('booking-book'));
        expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('visitor_name');
    });

    test.each([['user-1'], [null]])('«Пожелание»: closed at first, typed by a client (%s) it goes with the booking and stays with the draft', async (userId) => {
        mockSessionUser = { userId, ready: true };
        mockSlots = [SLOT_MORNING];
        const client = createTestQueryClient();
        const show = (step: React.ReactElement) => <QueryClientProvider client={client}><BookingProvider><Seeded seed={seed}>{step}</Seeded></BookingProvider></QueryClientProvider>;
        const view = render(show(<BookingStep6Confirm />));
        expect(await screen.findByText('Без пожеланий')).toBeTruthy();
        expect(screen.queryByTestId('booking-client-note')).toBeNull();
        fireEvent.press(screen.getByLabelText('Добавить пожелание'));
        const field = screen.getByTestId('booking-client-note');
        expect(field.props.maxLength).toBe(300);
        fireEvent.changeText(field, '  Длинные волосы,\n без разговоров ');
        // Back to «Время» and here again: the draft keeps what was typed.
        view.rerender(show(<BookingStep5Time />));
        expect(await screen.findByLabelText('Шаг 2 из 3: Время')).toBeTruthy();
        view.rerender(show(<BookingStep6Confirm />));
        expect((await screen.findByTestId('booking-client-note')).props.value).toBe('  Длинные волосы,\n без разговоров ');
        if (!userId) return;
        fireEvent.press(screen.getByTestId('booking-book'));
        expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ client_note: 'Длинные волосы, без разговоров' }));
        fireEvent.press(screen.getByLabelText('Убрать пожелание'));
        fireEvent.press(screen.getByTestId('booking-book'));
        expect(mockCreate.mock.calls.at(-1)?.[0]).not.toHaveProperty('client_note');
    });

    describe('«Ваш телефон»', () => {
        const REQUIRED = 'Укажите номер телефона: по нему с вами свяжутся, если что-то изменится.';

        test('a client with a number, in the profile or by signing in, is not asked', async () => {
            for (const [row, account] of [[{ phone: '+996555000222' }, ''], [{ phone: null }, '996555000222']] as const) {
                known(row, account);
                const view = renderStep(<BookingStep6Confirm />, seed);
                await screen.findByTestId('booking-book');
                await act(async () => undefined);
                expect(screen.queryByTestId('booking-client-phone')).toBeNull();
                fireEvent.press(screen.getByTestId('booking-book'));
                expect(mockCreate.mock.calls.at(-1)?.[0]).not.toHaveProperty('client_phone');
                view.unmount();
            }
            expect(mockCreate).toHaveBeenCalledTimes(2);
        });

        test('going back to change the time keeps the name of the other person and the phone typed here', async () => {
            known({ phone: null });
            mockSlots = [SLOT_MORNING];
            const client = createTestQueryClient();
            const show = (step: React.ReactElement) => <QueryClientProvider client={client}><BookingProvider><Seeded seed={seed}>{step}</Seeded></BookingProvider></QueryClientProvider>;
            const view = render(show(<BookingStep6Confirm />));
            fireEvent.changeText(await screen.findByTestId('booking-client-phone'), '555 000 222');
            fireEvent.press(screen.getByTestId('booking-review-visitor-change'));
            fireEvent.changeText(screen.getByTestId('booking-visitor-name'), 'Айша');
            view.rerender(show(<BookingStep5Time />));
            expect(await screen.findByLabelText('Шаг 2 из 3: Время')).toBeTruthy();
            known({ phone: null });
            view.rerender(show(<BookingStep6Confirm />));
            expect((await screen.findByTestId('booking-visitor-name')).props.value).toBe('Айша');
            expect((await screen.findByTestId('booking-client-phone')).props.value).toBe('555 000 222');
            fireEvent.press(screen.getByTestId('booking-book'));
            expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ visitor_name: 'Айша', client_phone: '+996555000222' }));
        });

        test('a client without one gives it before the booking', async () => {
            known({ phone: null, whatsapp_phone: '+996700000002', whatsapp_verified: false });
            renderStep(<BookingStep6Confirm />, seed);
            const field = await screen.findByTestId('booking-client-phone');
            fireEvent.press(screen.getByTestId('booking-book'));
            expect(screen.getByText(REQUIRED)).toBeTruthy();
            fireEvent.changeText(field, '55512');
            expect(screen.queryByText(REQUIRED)).toBeNull();
            fireEvent.press(screen.getByTestId('booking-book'));
            expect(screen.getByText('Введите 9 цифр после +996. Номер другой страны начните с «+».')).toBeTruthy();
            expect(mockCreate).not.toHaveBeenCalled();
            fireEvent.changeText(field, '555 123 456');
            fireEvent.press(screen.getByTestId('booking-book'));
            expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ client_phone: '+996555123456', service_id: 'sv-1' }));
        });

        test('a confirmed WhatsApp number is already there: one press books', async () => {
            known({ phone: '', whatsapp_phone: '+996700000002', whatsapp_verified: true });
            renderStep(<BookingStep6Confirm />, seed);
            expect((await screen.findByTestId('booking-client-phone')).props.value).toBe('700 000 002');
            fireEvent.press(screen.getByTestId('booking-book'));
            expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ client_phone: '+996700000002' }));
        });

        test('a failed read stops nobody; the refusal of the server opens the field', async () => {
            known(null);
            renderStep(<BookingStep6Confirm />, seed);
            fireEvent.press(await screen.findByTestId('booking-book'));
            expect(mockCreate).toHaveBeenCalledTimes(1);
            act(() => mockCreateError?.(Object.assign(new Error('Укажите номер'), { status: 400, details: { ok: false, error: 'client_phone_required' } })));
            expect(await screen.findByTestId('booking-client-phone')).toBeTruthy();
            expect(screen.getByText(REQUIRED)).toBeTruthy();
        });
    });

    test('somebody took the time a moment ago: it is said, and the free times are read again', async () => {
        const client = createTestQueryClient();
        const invalidate = jest.spyOn(client, 'invalidateQueries');
        render(<QueryClientProvider client={client}><BookingProvider><Seeded seed={seed}><BookingStep6Confirm /></Seeded></BookingProvider></QueryClientProvider>);
        fireEvent.press(await screen.findByTestId('booking-book'));
        act(() => mockCreateError?.(Object.assign(new Error('The selected time is no longer available'), { status: 409, details: { ok: false, error: 'booking_slot_unavailable' } })));
        expect(mockToast.mock.calls).toEqual([['Это время уже недоступно. Выберите другое.', 'error']]);
        expect(mockNav.popTo.mock.calls).toEqual([['BookingStep5Time']]);
        expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([['slots'], ['day-counts']]);
    });

    test('no answer to the request: nobody says it failed, the time stays and the same press asks again', async () => {
        const lost = [new ApiError('Network request failed'), new ApiError('HTTP 504', 504)];
        known({ phone: '+996555000222' });
        renderStep(<BookingStep6Confirm />, seed);
        for (const error of lost) {
            fireEvent.press(await screen.findByTestId('booking-book'));
            act(() => mockCreateError?.(error));
        }
        expect(mockToast.mock.calls).toEqual(lost.map(() => ['Ответ от сервера не пришёл. Проверьте интернет и попробуйте ещё раз: второй записи не будет.', 'error']));
        expect(mockNav.popTo).not.toHaveBeenCalled();
        const [first, second] = mockCreate.mock.calls;
        expect(second).toEqual(first);
        expect(first[0]).toMatchObject({ staff_id: 'st-1', start_at: SLOT_MORNING.start_at });
        expect(first[0]).not.toHaveProperty('any_staff');
        // The service itself knows whether the visit may be there already: its own words are shown.
        act(() => mockCreateError?.(new ApiError('Сервис занят, запись могла создаться', 503, { ok: false, error: 'service_unavailable' })));
        expect(mockToast).toHaveBeenLastCalledWith('Сервис занят, запись могла создаться', 'error');
    });

    test('«Любой мастер»: the request says so, and «Вы записаны» names the master who got the client', async () => {
        renderStep(<BookingStep6Confirm />, { ...seed, staffId: 'any' });
        fireEvent.press(await screen.findByTestId('booking-book'));
        expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ staff_id: 'st-1', any_staff: true }));
        act(() => mockCreateSuccess?.('bk-9', 'st-2'));
        const action = mockNav.dispatch.mock.calls[0][0]({ routes: [{ name: 'Main' }, { name: 'BookingStep6Confirm' }] });
        expect(action.payload.routes[1]).toMatchObject({ name: 'BookingDone', params: { id: 'bk-9', master: 'Бектур' } });
    });

    test('the time was gone behind the sign-in, or while the booking was being made: said when the client is here and the answer is known', async () => {
        const { slot: _slot, ...withoutTime } = seed;
        const client = createTestQueryClient();
        const step = () => <QueryClientProvider client={client}><BookingProvider><Seeded seed={withoutTime}><BookingStep6Confirm /></Seeded></BookingProvider></QueryClientProvider>;
        for (const [focused, creating] of [[false, false], [true, true]]) {
            jest.clearAllMocks();
            [mockFocused, mockCreating] = [focused, creating];
            const view = render(step());
            await act(async () => undefined);
            expect(mockNav.popTo).not.toHaveBeenCalled();
            [mockFocused, mockCreating] = [true, false];
            view.rerender(step());
            await waitFor(() => expect(mockNav.popTo.mock.calls).toEqual([['BookingStep5Time']]));
            expect(mockToast).toHaveBeenCalledTimes(1);
            view.unmount();
        }
    });

    test('«Записаться» calls the create mock; success opens «Вы записаны» in place of the flow', async () => {
        renderStep(<BookingStep6Confirm />, seed);
        fireEvent.press(await screen.findByTestId('booking-book'));
        expect(mockCreate).toHaveBeenCalledTimes(1);
        act(() => mockCreateSuccess?.('bk-9'));
        expect(mockNav.dispatch).toHaveBeenCalledTimes(1);
        const action = mockNav.dispatch.mock.calls[0][0]({ routes: [{ name: 'Main' }, { name: 'Booking' }, { name: 'BookingStep6Confirm' }] });
        expect(action.payload.routes).toEqual([
            { name: 'Main' },
            { name: 'BookingDone', params: { id: 'bk-9', when: 'Ср, 9 декабря • 10:00–11:00', salon: 'Low Fade', master: 'Айгуль' } },
        ]);
    });
});

describe('«Вы записаны»', () => {
    test('the check, the title, the visit, a success haptic, the status and the pending line', async () => {
        mockParams = { id: 'bk-1', when: 'Ср, 9 декабря • 10:00–11:00', salon: 'Low Fade', master: 'Айгуль' };
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BookingDoneScreen />
            </QueryClientProvider>,
        );
        expect(screen.getByText('Вы записаны')).toBeTruthy();
        expect(screen.getByText('Ср, 9 декабря • 10:00–11:00')).toBeTruthy();
        expect(screen.getByText('Low Fade · Айгуль')).toBeTruthy();
        expect(screen.getByLabelText('Запись создана')).toBeTruthy();
        expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
        expect(await screen.findByText('В ожидании')).toBeTruthy();
        expect(screen.getByText('Ждём подтверждения записи — мы сообщим.')).toBeTruthy();

        fireEvent.press(screen.getByText('Открыть запись'));
        expect(mockNav.replace).toHaveBeenCalledWith('BookingDetails', { id: 'bk-1' });
        fireEvent.press(screen.getByText('На главную'));
        expect(mockNav.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Main', params: { screen: 'Home' } }] });
    });
});

describe('«×»', () => {
    const empty = { branches: [], branchId: '', serviceIds: [], staffId: '', selectedSlot: null };

    test('asks only when something was chosen', () => {
        expect(hasBookingChoices(empty)).toBe(false);
        expect(hasBookingChoices({ ...empty, branches: [1], branchId: 'br-1' })).toBe(false);
        expect(hasBookingChoices({ ...empty, branches: [1, 2], branchId: 'br-1' })).toBe(true);
        expect(hasBookingChoices({ ...empty, serviceIds: ['sv-1'] })).toBe(true);
    });

    test('nothing chosen: it leaves without asking', async () => {
        renderStep(<BookingCancelButton />, { branches: [TWO_BRANCHES[0]] });
        fireEvent.press(await screen.findByLabelText('Выйти из записи'));
        await waitFor(() => expect(mockNav.dispatch).toHaveBeenCalledTimes(1));
        expect(mockConfirm).not.toHaveBeenCalled();
    });

    test('«Выйти из записи?» with «Остаться» / «Выйти»; leaving goes back to where the flow started', async () => {
        renderStep(<BookingCancelButton />, { branchId: 'br-1', serviceIds: ['sv-1'] });
        fireEvent.press(await screen.findByLabelText('Выйти из записи'));
        await waitFor(() => expect(mockNav.dispatch).toHaveBeenCalledTimes(1));
        expect(mockConfirm).toHaveBeenCalledWith({
            title: 'Выйти из записи?',
            message: 'Выбранное не сохранится.',
            confirmLabel: 'Выйти',
            cancelLabel: 'Остаться',
        });
        const action = mockNav.dispatch.mock.calls[0][0]({ routes: [{ name: 'Main' }, { name: 'Business' }, { name: 'Booking' }, { name: 'BookingStep5Time' }, { name: 'BookingStep6Confirm' }] });
        expect(action.payload.routes).toEqual([{ name: 'Main' }, { name: 'Business' }]);
    });
});
