/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QuickDesk } from '@/app/dashboard/bookings/components/QuickDesk';
import { bookingsRu } from '@/app/_components/i18n/dictionaries/bookings.ru';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import { createInternalBooking, getFreeSlotsForServiceDay } from '@/lib/bookingDashboardService';

const mockTransfers: { staff_id: string; branch_id: string; date: string }[] = [];
const mockServiceMap = new Map([['service1', new Set(['staff1'])]]);
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({locale: 'ru', t: (key: string, fallback: string) => ({...bookingsRu, ...staffRu} as Record<string, string>)[key] ?? fallback}),
}));
jest.mock('@/app/dashboard/bookings/components/useTemporaryTransfers', () => ({useTemporaryTransfers: () => ({rows: mockTransfers, error: null, retry: () => {}})}));
jest.mock('@/app/dashboard/bookings/components/useServiceStaffMap', () => ({useServiceStaffMap: () => ({serviceToStaffMap: mockServiceMap, error: false, retry: () => {}})}));
jest.mock('@/app/dashboard/bookings/components/SellVisitPackageModal', () => ({SellVisitPackageModal: () => null}));
jest.mock('@/lib/bookingDashboardService', () => ({getFreeSlotsForServiceDay: jest.fn(), createInternalBooking: jest.fn()}));
jest.mock('@/lib/funnelEvents', () => ({trackFunnelEvent: jest.fn(), getSessionId: () => 'test-session'}));
let mockCounts: Map<string, {state: string}> | null = null;
jest.mock('@/app/b/[slug]/hooks/useDayCounts', () => ({useDayCounts: () => ({counts: mockCounts})}));

const props = {
    bizId: 'biz1', timezone: 'Asia/Bishkek',
    branches: [{id: 'branch1', name: 'Branch One'}, {id: 'branch2', name: 'Branch Two'}],
    staff: [{id: 'staff1', branch_id: 'branch1', full_name: 'Staff One'}],
    services: [{id: 'service1', branch_id: 'branch1', name_ru: 'Service One', duration_min: 60, price_from: 500, price_to: 700}],
};
const slot = {staff_id: 'staff1', branch_id: 'branch1', start_at: '2030-10-14T03:00:00Z', end_at: '2030-10-14T04:00:00Z'};
beforeEach(() => {
    jest.clearAllMocks(); mockTransfers.splice(0); mockCounts = null;
    jest.mocked(getFreeSlotsForServiceDay).mockResolvedValue([slot]);
    jest.mocked(createInternalBooking).mockResolvedValue('test-booking-id');
});
function chooseVisit() {
    fireEvent.change(screen.getByLabelText('Филиал'), {target: {value: 'branch1'}});
    fireEvent.change(screen.getByLabelText('Дата'), {target: {value: '2030-10-14'}});
    fireEvent.change(screen.getByLabelText('Мастер'), {target: {value: 'staff1'}});
    fireEvent.change(screen.getByLabelText('Услуга'), {target: {value: 'service1'}});
}
const createButton = () => screen.getByRole('button', {name: 'Создать запись'}) as HTMLButtonElement;

it('exposes all scheduling inputs and only creates from a real available slot', async () => {
    render(<QuickDesk {...props} />);
    expect(createButton().disabled).toBe(true);
    for (const label of ['Филиал', 'Дата', 'Мастер', 'Услуга', 'Время']) expect(screen.getByLabelText(label)).toBeTruthy();
    chooseVisit();
    await waitFor(() => expect(createButton().disabled).toBe(false));
    expect(screen.getByRole('option', {name: '09:00–10:00'})).toBeTruthy();
    fireEvent.click(createButton());
    await waitFor(() => expect(createInternalBooking).toHaveBeenCalledWith({
        bizId: 'biz1', branchId: 'branch1', serviceId: 'service1', staffId: 'staff1',
        startAtISO: slot.start_at, minutes: 60, clientId: null, clientName: null, clientPhone: null,
        // Client-side booking errors are shown in the dashboard language.
        t: expect.any(Function),
    }));
    await waitFor(() => expect(screen.getByText('Создана запись #test-boo')).toBeTruthy());
    expect(createButton().disabled).toBe(true);
});

it('the only branch is chosen already, so its masters are offered at once', () => {
    render(<QuickDesk {...props} branches={[props.branches[0]]} />);
    expect((screen.getByLabelText('Филиал') as HTMLSelectElement).value).toBe('branch1');
    expect(screen.getByRole('option', {name: 'Staff One'})).toBeTruthy();
});

it('never enables creation while loading or when the selected service has no free time', async () => {
    let resolveSlots!: (slots: typeof slot[]) => void;
    jest.mocked(getFreeSlotsForServiceDay).mockReturnValue(new Promise(resolve => {resolveSlots = resolve;}));
    render(<QuickDesk {...props} />); chooseVisit();
    expect(screen.getByText('Ищем свободное время…')).toBeTruthy();
    expect(createButton().disabled).toBe(true);
    resolveSlots([]);
    await waitFor(() => expect(screen.getByText('Свободного времени нет')).toBeTruthy());
    expect(createButton().disabled).toBe(true);
});

it('keeps the master and the service on another day, asks for its times and starts over with another branch (B-048)', async () => {
    render(<QuickDesk {...props} />); chooseVisit();
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Дата'), {target: {value: '2030-10-15'}});
    // The times of the former day are gone at once: nothing is created from them.
    expect(createButton().disabled).toBe(true);
    expect((screen.getByLabelText('Мастер') as HTMLSelectElement).value).toBe('staff1');
    expect((screen.getByLabelText('Услуга') as HTMLSelectElement).value).toBe('service1');
    await waitFor(() => expect(getFreeSlotsForServiceDay).toHaveBeenLastCalledWith({bizId: 'biz1', serviceId: 'service1', staffId: 'staff1', day: '2030-10-15'}));
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Филиал'), {target: {value: 'branch2'}});
    expect(screen.queryByRole('option', {name: 'Staff One'})).toBeNull();
    expect(createButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Филиал'), {target: {value: 'branch1'}});
    expect((screen.getByLabelText('Мастер') as HTMLSelectElement).value).toBe('');
});

it('a day without free time says why and leads to the nearest day; a service shows its price', async () => {
    mockCounts = new Map([['2030-10-14', {state: 'off'}], ['2030-10-15', {state: 'full'}], ['2030-10-16', {state: 'open'}]]);
    jest.mocked(getFreeSlotsForServiceDay).mockImplementation(async ({day}) => day === '2030-10-16' ? [slot] : []);
    render(<QuickDesk {...props} />); chooseVisit();
    expect(screen.getByRole('option', {name: 'Service One · 60 мин · 500–700 сом'})).toBeTruthy();
    await waitFor(() => expect(screen.getByText('В этот день мастер не работает')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Дата'), {target: {value: '2030-10-15'}});
    await waitFor(() => expect(screen.getByText('В этот день свободного времени уже нет')).toBeTruthy());
    fireEvent.click(screen.getByTestId('booking-nearest-day'));
    expect((screen.getByLabelText('Дата') as HTMLInputElement).value).toBe('2030-10-16');
    await waitFor(() => expect(createButton().disabled).toBe(false));
});

it('does not keep a master who works in another branch on the new day', async () => {
    mockTransfers.push({staff_id: 'staff1', branch_id: 'branch2', date: '2030-10-15'});
    render(<QuickDesk {...props} />); chooseVisit();
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Дата'), {target: {value: '2030-10-15'}});
    expect(screen.queryByRole('option', {name: 'Staff One'})).toBeNull();
    expect((screen.getByLabelText('Мастер') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Услуга') as HTMLSelectElement).disabled).toBe(true);
});

it('uses existing domain work-location resolution for a temporary branch transfer', () => {
    mockTransfers.push({staff_id: 'staff1', branch_id: 'branch2', date: '2030-10-14'});
    render(<QuickDesk {...props} />);
    fireEvent.change(screen.getByLabelText('Филиал'), {target: {value: 'branch2'}});
    fireEvent.change(screen.getByLabelText('Дата'), {target: {value: '2030-10-14'}});
    expect(screen.getByRole('option', {name: 'Staff One'})).toBeTruthy();
    expect(createButton().disabled).toBe(true);
});

it('renders booking failures rather than silently resetting the form', async () => {
    jest.mocked(createInternalBooking).mockRejectedValueOnce(new Error('SLOT_BUSY'));
    render(<QuickDesk {...props} />); chooseVisit();
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('SLOT_BUSY'));
    expect((screen.getByLabelText('Услуга') as HTMLSelectElement).value).toBe('service1');
});

it('a new client without a name or a phone: the button works, says what is missing and books nothing', async () => {
    render(<QuickDesk {...props} />); chooseVisit();
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', {name: 'Новый клиент По телефону или на месте'}));
    fireEvent.click(createButton());
    expect(await screen.findByText('Введите имя клиента')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Имя'), {target: {value: 'L'}});
    fireEvent.click(createButton());
    expect(await screen.findByText('Имя: от 2 до 100 символов')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Имя'), {target: {value: 'LIVE TEST'}});
    fireEvent.click(createButton());
    expect(await screen.findByText('Введите телефон клиента')).toBeTruthy();
    expect(createInternalBooking).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Телефон'), {target: {value: '+996500123456'}});
    fireEvent.click(createButton());
    await waitFor(() => expect(createInternalBooking).toHaveBeenCalledWith(expect.objectContaining({clientName: 'LIVE TEST', clientPhone: '+996500123456'})));
});
