/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { BranchScheduleEditor } from '@/components/admin/branches/BranchScheduleEditor';
import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

const save = () => screen.getByRole('button', { name: 'branches.schedule.saveButton' });

describe('branch hours editor', () => {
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
    test('a branch without hours: the usual ones are offered, called unsaved, and written only by the button', async () => {
        render(<BranchScheduleEditor bizId="biz" branchId="branch" apiBase="/api/branches" />);
        expect(screen.getByText('branches.schedule.notSet')).toBeTruthy();
        expect((screen.getByLabelText('scheduling.start') as HTMLInputElement).value).toBe('09:00');
        expect(global.fetch).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('scheduling.end'), { target: { value: '19:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'воскресенье' }));
        expect(screen.getByRole('button', { name: 'воскресенье' }).getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(save());
        await screen.findByText('branches.schedule.success');
        expect(screen.queryByText('branches.schedule.notSet')).toBeNull();
        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe('/api/branches/branch/schedule');
        const sent = JSON.parse(init.body).schedule;
        expect(sent).toHaveLength(7);
        expect(sent.slice(0, 6).every((day: { intervals: unknown }) => JSON.stringify(day.intervals) === JSON.stringify([{ start: '09:00', end: '19:00' }]))).toBe(true);
        expect(sent[6]).toEqual({ day_of_week: 0, intervals: [], breaks: [] });
    });
    test('one time for the week is refused while it is wrong or for no day', async () => {
        render(<BranchScheduleEditor bizId="biz" branchId="branch" initialSchedule={[{ day_of_week: 1, intervals: [{ start: '10:00', end: '18:00' }] }]} />);
        expect(screen.queryByText('branches.schedule.notSet')).toBeNull();
        fireEvent.change(screen.getByLabelText('scheduling.end'), { target: { value: '09:00' } });
        fireEvent.click(save());
        expect((await screen.findByRole('alert')).textContent).toBe('scheduling.simple.badTime');
        fireEvent.change(screen.getByLabelText('scheduling.end'), { target: { value: '18:00' } });
        expect(screen.queryByRole('alert')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'понедельник' }));
        fireEvent.click(save());
        expect((await screen.findByRole('alert')).textContent).toBe('scheduling.simple.noDays');
        expect(global.fetch).not.toHaveBeenCalled();
    });
    test('days of their own start with the usual hours and a break with an hour at one; one time comes back while the days are alike', () => {
        const week = [1, 2].map((day_of_week) => ({ day_of_week, intervals: [{ start: '10:00', end: '18:00' }], breaks: [] }));
        render(<BranchScheduleEditor bizId="biz" branchId="branch" initialSchedule={week} />);
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.simple.perDay' }));
        const wednesday = within(screen.getByRole('region', { name: 'среда' }));
        fireEvent.click(wednesday.getByRole('button', { name: 'scheduling.setHours' }));
        expect((wednesday.getByLabelText('scheduling.work: scheduling.start 1') as HTMLInputElement).value).toBe('10:00');
        expect((wednesday.getByLabelText('scheduling.work: scheduling.end 1') as HTMLInputElement).value).toBe('18:00');
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.simple.same' }));
        expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(3);
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.simple.perDay' }));
        fireEvent.click(within(screen.getByRole('region', { name: 'среда' })).getByRole('button', { name: 'scheduleForm.addBreak' }));
        expect((screen.getByLabelText('scheduling.breaks: scheduling.start 1') as HTMLInputElement).value).toBe('13:00');
        expect(screen.queryByRole('button', { name: 'scheduling.simple.same' })).toBeNull();
    });
    test('one button gives every day the hours of the first open one, once they are filled', async () => {
        const saturday = { day_of_week: 6, intervals: [{ start: '10:00', end: '15:00' }], breaks: [] };
        render(<BranchScheduleEditor bizId="biz" branchId="branch" initialSchedule={[saturday]} />);
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.simple.perDay' }));
        expect(within(screen.getByRole('region', { name: 'суббота' })).getByTestId('repeat-hours')).toBeTruthy();
        // Monday is the first open day now, but one of its times is empty: there is nothing to repeat yet.
        const monday = within(screen.getByRole('region', { name: 'понедельник' }));
        fireEvent.click(monday.getByRole('button', { name: 'scheduling.setHours' }));
        fireEvent.change(monday.getByLabelText('scheduling.work: scheduling.start 1'), { target: { value: '' } });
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
        fireEvent.click(screen.getByRole('button', { name: 'scheduling.simple.perDay' }));
        // A second range has no time to suggest.
        fireEvent.click(within(screen.getByRole('region', { name: 'понедельник' })).getByRole('button', { name: 'scheduleForm.addInterval' }));
        fireEvent.click(save());
        await screen.findByText('scheduling.invalid');
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
