/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { readScheduleConflicts } from '@shared-client/scheduleConflicts';

import { scheduleFormEn, scheduleFormKy, scheduleFormRu } from '@/app/_components/i18n/dictionaries/scheduleForm';
import TransferStaffDialog from '@/app/dashboard/staff/[id]/TransferStaffDialog';
import { BranchScheduleEditor } from '@/components/admin/branches/BranchScheduleEditor';
import { ConflictList } from '@/components/scheduling/ScheduleConflicts';
import TimeOffEditor from '@/components/scheduling/TimeOffEditor';

let mockLocale = 'ru';
const mockDictionaries: Record<string, Record<string, string>> = { ru: scheduleFormRu, ky: scheduleFormKy, en: scheduleFormEn };
const mockT = (key: string, fallback?: string) => mockDictionaries[mockLocale][key] ?? fallback ?? key;
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: mockLocale, t: mockT }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const booking = {
    id: 'b1', start_at: '2026-12-21T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
    services: [{ name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' }],
};
const refusal = (message: string, extra: object = {}) => ({ ok: false, error: 'conflict', message, details: [booking], total: 1, ...extra });

const originalFetch = global.fetch;
beforeEach(() => { mockLocale = 'ru'; });
afterEach(() => { global.fetch = originalFetch; });
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('ConflictList', () => {
    test.each([['ru', 'Стрижка', 'Показаны первые 1 из 23'], ['ky', 'Чач кыркуу', '23 жазылуунун алгачкы 1'], ['en', 'Haircut', 'Showing the first 1 of 23']])(
        '%s: the time of the business, the client, the service, the count', (locale, service, more) => {
            mockLocale = locale;
            render(<ConflictList conflicts={readScheduleConflicts(refusal('m', { total: 23 }))} timezone="UTC" />);
            const link = screen.getByRole('link');
            expect(link.getAttribute('href')).toBe('/booking/b1#move');
            expect(link.getAttribute('target')).toBe('_blank');
            expect(link.textContent).toContain('11:00');
            expect(link.textContent).toContain('Айгуль');
            expect(link.textContent).toContain(service);
            expect(link.textContent).not.toContain('Азиз');
            expect(screen.getByText(new RegExp(more))).toBeTruthy();
        });

    test('the old answer (times only), only a count, and no conflict at all', () => {
        const { rerender, container } = render(<ConflictList conflicts={readScheduleConflicts({ details: [{ id: 'b1', start_at: '2026-12-21T05:00:00Z' }] })} timezone="Asia/Bishkek" />);
        expect(screen.getByRole('link').textContent).toContain('11:00 · Запись');
        rerender(<ConflictList conflicts={readScheduleConflicts({ details: [], total: 4 })} />);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Всего таких записей: 4.')).toBeTruthy();
        rerender(<ConflictList conflicts={readScheduleConflicts({ message: 'm' })} />);
        expect(container.textContent).toBe('');
    });

    test('«Закрыть и решить позже» stands above a long list and scrolls into view (375 px)', () => {
        const scrollIntoView = jest.fn();
        Element.prototype.scrollIntoView = scrollIntoView;
        const many = Array.from({ length: 20 }, (_, index) => ({ ...booking, id: `b${index}` }));
        render(<ConflictList conflicts={readScheduleConflicts({ details: many, total: 20 })} onCloseLater={jest.fn()} />);
        const button = screen.getByRole('button', { name: scheduleFormRu['scheduleForm.closeLater'] });
        const firstLink = screen.getAllByRole('link')[0];
        expect(button.compareDocumentPosition(firstLink) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
});

describe('every refused change shows the list', () => {
    test('an absence', async () => {
        global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => (init?.method === 'POST'
            ? answer(409, refusal('На эти даты уже есть записи клиентов.')) : answer(200, { ok: true, data: { today: '2026-12-16', items: [] } }))) as never;
        const { container } = render(<TimeOffEditor staffId="s1" onChanged={async () => undefined} />);
        await screen.findByText(scheduleFormRu['scheduleForm.absenceEmpty']);
        const [from, to] = Array.from(container.querySelectorAll('input[type="date"]'));
        fireEvent.change(from, { target: { value: '2026-12-21' } });
        fireEvent.change(to, { target: { value: '2026-12-22' } });
        fireEvent.click(await screen.findByRole('button', { name: scheduleFormRu['scheduleForm.absenceReviewButton'] }));
        fireEvent.click(screen.getByRole('button', { name: scheduleFormRu['scheduleForm.absenceConfirm'] }));
        expect((await screen.findByRole('link')).textContent).toContain('Айгуль');
        expect(screen.getByText(scheduleFormRu['scheduleForm.closeLaterTitle'])).toBeTruthy();
    });

    test('«Закрыть и решить позже» sends the same days again and tells how many bookings are left', async () => {
        const bodies: object[] = [];
        const changed = jest.fn();
        window.addEventListener('kezek:bookings-to-decide', changed);
        global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
            if (init?.method !== 'POST') return answer(200, { ok: true, data: { today: '2026-12-16', items: [] } });
            bodies.push(JSON.parse(String(init.body)));
            return bodies.length === 1 ? answer(409, refusal('На эти даты уже есть записи клиентов.')) : answer(200, { ok: true, data: { openBookings: 3 } });
        }) as never;
        const { container } = render(<TimeOffEditor staffId="s1" onChanged={async () => undefined} />);
        await screen.findByText(scheduleFormRu['scheduleForm.absenceEmpty']);
        const [from, to] = Array.from(container.querySelectorAll('input[type="date"]'));
        fireEvent.change(from, { target: { value: '2026-12-21' } });
        fireEvent.change(to, { target: { value: '2026-12-22' } });
        fireEvent.click(await screen.findByRole('button', { name: scheduleFormRu['scheduleForm.absenceReviewButton'] }));
        expect(screen.queryByRole('button', { name: 'Закрыть и решить позже' })).toBeNull();
        // Said before the confirmation: later the rest of the days cannot be opened.
        expect(screen.getByRole('status').textContent).toContain(scheduleFormRu['scheduleForm.absenceStartedHint']);
        fireEvent.click(screen.getByRole('button', { name: scheduleFormRu['scheduleForm.absenceConfirm'] }));
        expect(await screen.findByText(/клиенты сами ничего не узнают/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Закрыть и решить позже' }));
        expect(await screen.findByText(/Осталось решить по записям: 3\./)).toBeTruthy();
        expect(bodies).toEqual([{ from: '2026-12-21', to: '2026-12-22', reason: '' }, { from: '2026-12-21', to: '2026-12-22', reason: '', closeWithBookings: true }]);
        expect(changed).toHaveBeenCalledTimes(1);
        window.removeEventListener('kezek:bookings-to-decide', changed);
    });

    test('branch hours name the master; an edit clears the list', async () => {
        global.fetch = jest.fn(async () => answer(409, refusal('Новые часы конфликтуют с записями клиентов.'))) as never;
        render(<BranchScheduleEditor bizId="biz" branchId="branch" />);
        fireEvent.click(screen.getByRole('button', { name: 'branches.schedule.saveButton' }));
        const link = await screen.findByRole('link');
        expect(link.textContent).toContain('Стрижка · Азиз');
        // Branch hours are not a day off: nothing to close here.
        expect(screen.queryByRole('button', { name: 'Закрыть и решить позже' })).toBeNull();
        fireEvent.click(screen.getAllByRole('button', { name: 'scheduling.add' })[0]);
        expect(screen.queryByRole('link')).toBeNull();
    });

    test('a transfer', async () => {
        global.fetch = jest.fn(async () => answer(409, refusal('Перевод конфликтует с записями клиентов.', { error: 'SCHEDULE_BOOKING_CONFLICT' }))) as never;
        render(<TransferStaffDialog staffId="s1" currentBranchId="a" branches={[{ id: 'a', name: 'А' }, { id: 'b', name: 'Б' }]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Перевести сотрудника' }));
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
        fireEvent.click(screen.getByRole('button', { name: 'Подтвердить перевод' }));
        expect((await screen.findByRole('link')).textContent).toContain('Айгуль');
        expect(screen.getAllByText('Перевод конфликтует с записями клиентов.')).toHaveLength(1);
    });
});
