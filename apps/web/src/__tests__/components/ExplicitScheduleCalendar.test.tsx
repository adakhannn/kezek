/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ScheduleCalendar, { ScheduleDays } from '@/components/scheduling/ScheduleCalendar';

const snapshot = { revision: 0, timezone: 'Asia/Bishkek', today: '2026-09-18', days: [{ date: '2026-09-18', branch_id: 'branch', source: 'unconfigured', intervals: [], breaks: [] }] };
describe('explicit schedule screens', () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; });
    test('viewing does not create a graph or invent 09:00 hours', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: snapshot }) });
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByText('График не задан');
        expect(screen.queryByText(/09:00/)).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('/api/staff/me/schedule', expect.objectContaining({ cache: 'no-store' }));
    });
    test('a picked day off reads as a day off, a vacation as not working', async () => {
        const closed = (date: string, kind?: string) => ({ date, branch_id: 'branch', source: 'absence', intervals: [], breaks: [], time_off_kind: kind });
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: { ...snapshot, days: [closed('2026-09-18', 'day_off'), closed('2026-09-19', 'absence'), closed('2026-09-20')] } }) });
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        expect(await screen.findAllByText('Выходной')).toHaveLength(1);
        expect(screen.getAllByText('scheduleForm.statusAbsence')).toHaveLength(2);
    });
    test('a day of a closed branch says so with the reason and cannot be edited', async () => {
        const closed = { date: '2026-09-18', branch_id: 'branch', source: 'week', intervals: [], breaks: [], branch_closed: true, branch_closed_until: '2026-09-19', branch_closed_note: 'Ремонт' };
        const off = { date: '2026-09-20', branch_id: 'branch', source: 'week', intervals: [], breaks: [] };
        render(<ScheduleDays snapshot={{ ...snapshot, days: [closed, off] } as never} branches={[]} onEdit={jest.fn()} />);
        expect(screen.getByText('branchClosed.short')).toBeTruthy();
        expect(screen.getByText('Ремонт')).toBeTruthy();
        expect(screen.getAllByText('Выходной')).toHaveLength(1);
        // Its hours are still in the plan: an editor opened on the empty day would overwrite them.
        expect(screen.getAllByRole('button')).toHaveLength(1);
    });
    test('network failure is not rendered as an empty schedule', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('Связь прервана'));
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByRole('alert');
        expect(screen.queryByText('График не задан')).toBeNull();
    });
    test('calendar navigation requests another period without writing', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: snapshot }) });
        render(<ScheduleCalendar endpoint="/api/staff/me/schedule" branches={[]} />);
        await screen.findByText('График не задан');
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.next' }));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/staff/me/schedule?from=2026-10-02', expect.objectContaining({ cache: 'no-store' })));
    });
});
