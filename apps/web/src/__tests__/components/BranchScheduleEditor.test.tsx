/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { BranchScheduleEditor } from '@/components/admin/branches/BranchScheduleEditor';
import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

describe('branch day-by-day editor', () => {
    const originalFetch = global.fetch;
    beforeEach(() => { global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }); });
    afterEach(() => { global.fetch = originalFetch; });
    test('preserves split intervals, different weekdays and breaks on save', async () => {
        const monday = { day_of_week: 1, intervals: [{ start: '08:00', end: '12:00' }, { start: '15:00', end: '19:00' }], breaks: [{ start: '10:00', end: '10:30' }] };
        const tuesday = { day_of_week: 2, intervals: [{ start: '11:00', end: '17:00' }], breaks: [] };
        const heard = jest.fn();
        window.addEventListener(PAGES_CHANGED_EVENT, heard, { once: true });
        render(<BranchScheduleEditor bizId="biz" branchId="branch" initialSchedule={[monday, tuesday]} />);
        fireEvent.click(screen.getByRole('button', { name: 'branches.schedule.saveButton' }));
        await screen.findByText('branches.schedule.success');
        const sent = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).schedule;
        expect(sent).toHaveLength(7);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(sent[0]).toEqual(monday);
        expect(sent[1]).toEqual(tuesday);
        expect(sent[6]).toEqual({ day_of_week: 0, intervals: [], breaks: [] });
    });
    test('does not invent hours or write while opening the form', () => {
        const { container } = render(<BranchScheduleEditor bizId="biz" branchId="branch" />);
        expect(container.querySelector('input[type="time"]')).toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
    });
    test('one button gives every day the hours of the first open one, once they are filled', async () => {
        const saturday = { day_of_week: 6, intervals: [{ start: '10:00', end: '15:00' }], breaks: [] };
        render(<BranchScheduleEditor bizId="biz" branchId="branch" initialSchedule={[saturday]} />);
        expect(within(screen.getByRole('region', { name: 'суббота' })).getByTestId('repeat-hours')).toBeTruthy();
        // Monday is the first open day now, but its times are still empty: there is nothing to repeat yet.
        const monday = within(screen.getByRole('region', { name: 'понедельник' }));
        fireEvent.click(monday.getByRole('button', { name: 'scheduling.add' }));
        expect(screen.queryByTestId('repeat-hours')).toBeNull();
        fireEvent.change(monday.getByLabelText('scheduling.work: scheduling.start 1'), { target: { value: '09:00' } });
        fireEvent.change(monday.getByLabelText('scheduling.work: scheduling.end 1'), { target: { value: '19:00' } });
        fireEvent.click(screen.getByTestId('repeat-hours'));
        // All days are the same: the button has nothing left to do. Words stand in its place, and the keyboard is on them.
        expect(screen.queryByTestId('repeat-hours')).toBeNull();
        expect(monday.getByRole('status').textContent).toBe('scheduling.repeatedEveryDay');
        expect(document.activeElement).toBe(monday.getByRole('status'));
        fireEvent.click(within(screen.getByRole('region', { name: 'воскресенье' })).getByRole('button', { name: 'scheduling.work: scheduling.remove 1' }));
        expect(screen.queryByTestId('hours-repeated')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'branches.schedule.saveButton' }));
        await screen.findByText('branches.schedule.success');
        const sent = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).schedule;
        expect(sent.slice(0, 6).every((day: { intervals: unknown }) => JSON.stringify(day.intervals) === JSON.stringify([{ start: '09:00', end: '19:00' }]))).toBe(true);
        expect(sent[6]).toEqual({ day_of_week: 0, intervals: [], breaks: [] });
    });
    test('rejects incomplete interval before any request', async () => {
        render(<BranchScheduleEditor bizId="biz" branchId="branch" />);
        fireEvent.click(within(screen.getByRole('region', { name: 'понедельник' })).getByRole('button', { name: 'scheduling.add' }));
        fireEvent.click(screen.getByRole('button', { name: 'branches.schedule.saveButton' }));
        await screen.findByText('scheduling.invalid');
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
