/**
 * «Новая запись» of the salon (B-048): another day keeps the master and the service, a day without free time says why and offers the
 * nearest one, the times are a grid and a service shows its price.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { fetchFreeSlots, fetchServiceStaffMap, fetchWorkLocations } from '../../../screens/manage/bookings/bookingsData';
import QuickDeskTab from '../../../screens/manage/bookings/QuickDeskTab';
import { todayInTz } from '../../../screens/manage/opsKit/dates';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('../../../screens/manage/bookings/bookingsData', () => ({
    ...jest.requireActual('../../../screens/manage/bookings/bookingsData'),
    fetchFreeSlots: jest.fn(),
    fetchServiceStaffMap: jest.fn(),
    fetchWorkLocations: jest.fn(),
}));
jest.setTimeout(20000);

const TZ = 'Asia/Bishkek';
const WAIT = { timeout: 5000 };
const day = (offset: number) => new Date(Date.parse(`${todayInTz(TZ)}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const slot = (offset: number, hour: string) => ({
    staff_id: 's-1', branch_id: 'br-1', start_at: `${day(offset)}T${hour}:00:00.000Z`, end_at: `${day(offset)}T${hour}:30:00.000Z`,
});
const options = {
    branches: [{ id: 'br-1', name: 'Центр' }],
    staff: [{ id: 's-1', full_name: 'Айгуль', branch_id: 'br-1' }, { id: 's-2', full_name: 'Бакыт', branch_id: 'br-1' }],
    services: [
        { id: 'sv-1', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 500, branch_id: 'br-1' },
        { id: 'sv-2', name_ru: 'Укладка', name_ky: null, name_en: null, duration_min: 40, price_from: null, price_to: null, branch_id: 'br-1' },
    ],
};
let days: { day: string; state: string }[] | null = null;

beforeEach(() => {
    jest.clearAllMocks();
    days = null;
    jest.mocked(fetchWorkLocations).mockResolvedValue([]);
    jest.mocked(fetchServiceStaffMap).mockResolvedValue(new Map([['sv-1', new Set(['s-1', 's-2'])], ['sv-2', new Set(['s-1'])]]));
    jest.mocked(fetchFreeSlots).mockResolvedValue([]);
    jest.mocked(apiRequest).mockImplementation(async (endpoint: string) => {
        if (endpoint.startsWith('/public/availability/days')) {
            if (!days) throw new Error('synthetic');
            return { ok: true, data: { days: days.map((item) => ({ ...item, count: 0, window: null })) } };
        }
        return { ok: true, data: [] };
    });
});

async function chooseVisit() {
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <QuickDeskTab bizId="biz-1" timezone={TZ} options={options} staffNotes={new Map()} />
        </QueryClientProvider>,
    );
    fireEvent.press(await screen.findByText('Айгуль', undefined, WAIT));
    fireEvent.press(await screen.findByText('Стрижка · 30 мин · 500 сом', undefined, WAIT));
}
const picked = (testID: string) => screen.getByTestId(testID).props.accessibilityState.selected;

test('another day keeps the master and the service; the times are a grid by parts of the day', async () => {
    jest.mocked(fetchFreeSlots).mockImplementation(async (params) => (params.day === day(1) ? [slot(1, '04'), slot(1, '10')] : []));
    await chooseVisit();
    expect(screen.getByText('Укладка · 40 мин')).toBeTruthy();
    expect(await screen.findByText('Свободного времени нет', undefined, WAIT)).toBeTruthy();

    fireEvent.press(screen.getByTestId('desk-date-next'));
    const first = await screen.findByTestId(`desk-slot-${slot(1, '04').start_at}`, undefined, WAIT);
    expect(first).toBeTruthy();
    expect(screen.getByText('10:00')).toBeTruthy();
    expect(screen.getByText('16:00')).toBeTruthy();
    expect(picked('desk-staff-s-1')).toBe(true);
    expect(picked('desk-service-sv-1')).toBe(true);
    // The first free time is chosen, so the booking can be made at once.
    await waitFor(() => expect(picked(`desk-slot-${slot(1, '04').start_at}`)).toBe(true));
    expect(jest.mocked(fetchFreeSlots).mock.calls.at(-1)?.[0]).toEqual({ bizId: 'biz-1', serviceId: 'sv-1', staffId: 's-1', day: day(1) });
});

test('a day off says so, and the nearest free day is one tap away', async () => {
    days = [{ day: day(0), state: 'off' }, { day: day(1), state: 'full' }, { day: day(2), state: 'open' }];
    jest.mocked(fetchFreeSlots).mockImplementation(async (params) => (params.day === day(2) ? [slot(2, '05')] : []));
    await chooseVisit();
    expect(await screen.findByText('В этот день мастер не работает', undefined, WAIT)).toBeTruthy();

    fireEvent.press(screen.getByTestId('desk-date-next'));
    expect(await screen.findByText('В этот день свободного времени уже нет', undefined, WAIT)).toBeTruthy();

    fireEvent.press(await screen.findByTestId('desk-nearest-day', undefined, WAIT));
    expect(await screen.findByText('11:00', undefined, WAIT)).toBeTruthy();
    expect(picked('desk-staff-s-1')).toBe(true);
});

test('another master keeps the service when he does it, and not when he does not', async () => {
    await chooseVisit();
    fireEvent.press(screen.getByText('Бакыт'));
    expect(picked('desk-service-sv-1')).toBe(true);
    expect(screen.queryByText('Укладка · 40 мин')).toBeNull();

    fireEvent.press(screen.getByText('Айгуль'));
    fireEvent.press(await screen.findByText('Укладка · 40 мин', undefined, WAIT));
    fireEvent.press(screen.getByText('Бакыт'));
    expect(picked('desk-service-sv-1')).toBe(false);
    expect(screen.queryByTestId('desk-no-time')).toBeNull();
});

test('a master without services: the reason is the master, and the branch only when it has none', async () => {
    jest.mocked(fetchServiceStaffMap).mockResolvedValue(new Map([['sv-1', new Set(['s-2'])]]));
    const show = (services: typeof options.services) => render(
        <QueryClientProvider client={createTestQueryClient()}>
            <QuickDeskTab bizId="biz-1" timezone={TZ} options={{ ...options, services }} staffNotes={new Map()} />
        </QueryClientProvider>,
    );
    const view = show(options.services);
    fireEvent.press(await screen.findByText('Айгуль', undefined, WAIT));
    expect(await screen.findByText('У мастера не отмечена ни одна услуга. Отметьте услуги на его странице.', undefined, WAIT)).toBeTruthy();
    view.unmount();

    show(options.services.map((service) => ({ ...service, branch_id: 'br-2' })));
    fireEvent.press(await screen.findByText('Айгуль', undefined, WAIT));
    expect(await screen.findByText('Нет услуг в филиале', undefined, WAIT)).toBeTruthy();
});

test('a master who works in another branch that day is not kept', async () => {
    jest.mocked(fetchWorkLocations).mockImplementation(async (_biz, date) => (date === day(1) ? [{ staff_id: 's-1', branch_id: 'br-2', date_on: date }] : []) as never);
    await chooseVisit();
    fireEvent.press(screen.getByTestId('desk-date-next'));
    await waitFor(() => expect(screen.queryByText('Айгуль')).toBeNull(), WAIT);
    expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('desk-service')).toBeNull();
    // Back on his own day he is still the choice.
    fireEvent.press(screen.getByTestId('desk-date-prev'));
    expect(await screen.findByText('Айгуль', undefined, WAIT)).toBeTruthy();
    expect(picked('desk-staff-s-1')).toBe(true);
});
