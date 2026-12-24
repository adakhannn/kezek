/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { walkInQueueRu } from '@/app/_components/i18n/dictionaries/walkInQueue.ru';
import AdminBookingsView from '@/app/dashboard/bookings/view';
import { WalkInQueueSettingsForm } from '@/app/dashboard/settings/WalkInQueueSettingsForm';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/dashboard/bookings/components/BookingsViewSections', () => ({
    BookingsViewTabs: ({ showQueue }: { showQueue?: boolean }) => <span data-testid="tabs">{showQueue ? 'queue-tab' : 'no-queue-tab'}</span>,
    CalendarDaySection: () => null,
}));
jest.mock('@/app/dashboard/bookings/components/DashboardBookingsListSection', () => ({ DashboardBookingsListSection: () => null }));
jest.mock('@/app/dashboard/bookings/components/QuickDesk', () => ({ QuickDesk: () => null }));

const initial = { mode: 'off' as const, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true };
let fetchMock: jest.Mock;

beforeEach(() => {
    jest.mocked(useLanguage).mockReturnValue({
        locale: 'ru', t: (key: string, fallback?: string) => (walkInQueueRu as Record<string, string>)[key] ?? fallback ?? key,
    } as ReturnType<typeof useLanguage>);
    fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }));
    global.fetch = fetchMock as unknown as typeof fetch;
});

test('the queue is off by default and its limits wait until it is on', () => {
    render(<WalkInQueueSettingsForm bizId="biz-1" initial={initial} />);
    expect((screen.getByTestId('walk-in-mode') as HTMLSelectElement).value).toBe('off');
    expect((screen.getByLabelText(walkInQueueRu['queue.settings.maxWaiting']) as HTMLInputElement).disabled).toBe(true);
});

test('saves the mode and the limits (clamped to the database bounds) as walkInQueue', async () => {
    render(<WalkInQueueSettingsForm bizId="biz-1" initial={initial} />);
    fireEvent.change(screen.getByTestId('walk-in-mode'), { target: { value: 'staff' } });
    fireEvent.change(screen.getByLabelText(walkInQueueRu['queue.settings.maxWaiting']), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('checkbox', { name: walkInQueueRu['queue.settings.noRadius'] }));
    fireEvent.click(screen.getByTestId('walk-in-settings-save'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/dashboard/contact-settings');
    expect(JSON.parse(init.body)).toEqual({ walkInQueue: { mode: 'staff', maxWaiting: 20, maxWaitMin: 120, callTimeoutMin: 5, joinRadiusM: null, requiresShift: true } });
    const saved = await screen.findByText(walkInQueueRu['queue.settings.saved']);
    // Next to the button: at the top of the block «Сохранено» would be off the screen.
    expect(screen.getByLabelText(walkInQueueRu['queue.settings.maxWaiting']).compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(saved.compareDocumentPosition(screen.getByTestId('walk-in-settings-save')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('how the queue lives with bookings by time is told where it is switched on, also while it is off', () => {
    render(<WalkInQueueSettingsForm bizId="biz-1" initial={initial} />);
    const together = screen.getByTestId('walk-in-together');
    expect(together.querySelector('summary')?.textContent).toBe(walkInQueueRu['queue.settings.together']);
    expect([...together.querySelectorAll('li')].map((line) => line.textContent)).toEqual(
        (['free', 'sooner', 'later', 'online', 'staff'] as const).map((key) => walkInQueueRu[`queue.settings.together.${key}`]));
});

test('a refused save shows the server message', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ ok: false, message: 'Проверьте значения' }) });
    render(<WalkInQueueSettingsForm bizId="biz-1" initial={{ ...initial, mode: 'staff' }} />);
    fireEvent.click(screen.getByTestId('walk-in-settings-save'));
    expect(await screen.findByText('Проверьте значения')).toBeTruthy();
});

test('the bookings workspace offers «Очередь» only while the queue is on', () => {
    const { rerender } = render(<AdminBookingsView bizId="biz" services={[]} staff={[]} branches={[]} />);
    expect(screen.getByTestId('tabs').textContent).toBe('no-queue-tab');
    rerender(<AdminBookingsView bizId="biz" services={[]} staff={[]} branches={[]} queueEnabled />);
    expect(screen.getByTestId('tabs').textContent).toBe('queue-tab');
});
