/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ScheduleCalendar from '@/components/scheduling/ScheduleCalendar';

const snapshot = { revision: 0, timezone: 'Asia/Bishkek', today: '2026-09-18', days: [{ date: '2026-09-18', branch_id: 'branch', source: 'unconfigured', intervals: [], breaks: [] }] };
describe('explicit schedule screens', () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; });
    test('viewing does not create a graph or invent 09:00 hours', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: snapshot }) });
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByText('График пока не назначен');
        expect(screen.queryByText(/09:00/)).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('/api/staff/me/schedule', expect.objectContaining({ cache: 'no-store' }));
    });
    test('network failure is not rendered as an empty schedule', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('Связь прервана'));
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByRole('alert');
        expect(screen.queryByText('График пока не назначен')).toBeNull();
    });
    test('calendar navigation requests another period without writing', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: snapshot }) });
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByText('График пока не назначен');
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.next' }));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/staff/me/schedule?from=2026-10-02', expect.objectContaining({ cache: 'no-store' })));
    });
});
