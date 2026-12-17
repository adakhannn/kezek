/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { BranchClosuresPanel } from '@/app/dashboard/branches/BranchClosuresPanel';

let mockLocale: 'ru' | 'ky' | 'en' = 'ru';
const mockDictionaries = { ru, ky, en } as unknown as Record<string, Record<string, string>>;
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: mockLocale, t: (key: string, fallback?: string) => mockDictionaries[mockLocale][key] ?? fallback ?? key }),
}));

const branches = [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }];
const closure = (id: string, branchId: string, from: string, to: string, note: string | null = null) => ({ id, branchId, branchName: branchId === 'b1' ? 'Центр' : 'Юг', from, to, note });
const booking = { id: 'k1', start_at: '2099-01-10T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз', services: [] };

const fetchMock = jest.fn();
let items: object[] = [];
const replies: { status: number; body: object }[] = [];
const sent = () => fetchMock.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => [url, init.method, JSON.parse(init.body)]);
const json = (status: number, body: object) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
    jest.clearAllMocks();
    mockLocale = 'ru'; items = []; replies.length = 0;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
        if (!init?.method) return json(200, { ok: true, data: { available: true, today: '2099-01-05', items } });
        const reply = replies.shift()!;
        return json(reply.status, reply.body);
    });
    global.fetch = fetchMock as never;
});

const fill = async (from: string, to?: string) => {
    fireEvent.change(await screen.findByLabelText(ru['branchClosures.from']), { target: { value: from } });
    if (to) fireEvent.change(screen.getByLabelText(ru['branchClosures.to']), { target: { value: to } });
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('closes all branches after a review, with the words for clients', async () => {
    render(<BranchClosuresPanel branches={branches} />);
    await fill('2099-01-10', '2099-01-12');
    fireEvent.change(screen.getByLabelText(ru['branchClosures.note']), { target: { value: ' Ремонт ' } });
    press('Продолжить');
    expect(sent()).toEqual([]);
    expect(screen.getByTestId('branch-closures-review').textContent).toContain('Все филиалы: закрыто 10 янв. 2099 – 12 янв. 2099.');
    replies.push({ status: 200, body: { ok: true, data: { ids: ['c1'], openBookings: 0 } } });
    press('Закрыть все филиалы');
    expect(await screen.findByText('Закрыто: 10 янв. 2099 – 12 янв. 2099.')).toBeTruthy();
    expect(sent()).toEqual([['/api/branches/closures', 'POST', { branchIds: 'all', from: '2099-01-10', to: '2099-01-12', note: 'Ремонт' }]]);
});

test('bookings of these days are listed with their master; «Закрыть и решить позже» is the second way', async () => {
    render(<BranchClosuresPanel branches={branches} />);
    await fill('2099-01-10');
    fireEvent.change(screen.getByLabelText(ru['branchClosures.branch']), { target: { value: 'b2' } });
    press('Продолжить');
    replies.push({ status: 409, body: { ok: false, error: 'conflict', message: 'Есть записи', details: [booking], total: 1 } });
    press('Закрыть филиал');
    const list = await screen.findByTestId('schedule-conflicts');
    expect(list.textContent).toContain('Айгуль');
    expect(list.textContent).toContain('Азиз');
    // The screen says that clients are told nothing.
    expect(list.textContent).toContain(ru['scheduleForm.closeLaterHint']);
    replies.push({ status: 200, body: { ok: true, data: { ids: ['c1'], openBookings: 1 } } });
    fireEvent.click(within(list).getByRole('button', { name: ru['scheduleForm.closeLater'] }));
    expect(await screen.findByText(/Осталось решить по записям: 1/)).toBeTruthy();
    const base = { branchIds: ['b2'], from: '2099-01-10', to: '2099-01-10', note: null };
    expect(sent().map(([, , body]) => body)).toEqual([base, { ...base, closeWithBookings: true }]);
});

test('a changed date asks for a new review; a wrong one never leaves the page', async () => {
    render(<BranchClosuresPanel branches={branches} />);
    await fill('2099-01-04');
    press('Продолжить');
    expect(screen.getByText(ru['branchClosures.invalid'])).toBeTruthy();
    await fill('2099-01-10');
    press('Продолжить');
    await fill('2099-01-11');
    expect(screen.queryByTestId('branch-closures-review')).toBeNull();
    expect(sent()).toEqual([]);
});

test('the same dates of both branches are one line, opened together after a question', async () => {
    items = [closure('c1', 'b1', '2099-01-04', '2099-01-07', 'Праздник'), closure('c2', 'b2', '2099-01-04', '2099-01-07', 'Праздник'), closure('c3', 'b1', '2099-02-01', '2099-02-01')];
    render(<BranchClosuresPanel branches={branches} />);
    const [first, second] = await screen.findAllByTestId('branch-closure');
    for (const text of ['Все филиалы', 'Праздник', 'Сейчас закрыто']) expect(first.textContent).toContain(text);
    expect(second.textContent).toContain('Центр');
    fireEvent.click(within(first).getByRole('button', { name: 'Открыть' }));
    expect(first.textContent).toContain(ru['branchClosures.openReviewStarted']);
    replies.push({ status: 200, body: { ok: true, data: { opened: 2 } } });
    fireEvent.click(within(first).getByRole('button', { name: 'Да, открыть' }));
    expect(await screen.findByText('Открыто: 5 янв. 2099 – 7 янв. 2099. Записаться снова можно.')).toBeTruthy();
    expect(sent()).toEqual([['/api/branches/closures', 'PATCH', { ids: ['c1', 'c2'] }]]);
});

test('one branch: no choice of a branch', async () => {
    render(<BranchClosuresPanel branches={[branches[0]]} />);
    await fill('2099-01-10');
    expect(screen.queryByLabelText(ru['branchClosures.branch'])).toBeNull();
    press('Продолжить');
    replies.push({ status: 200, body: { ok: true, data: { ids: ['c1'], openBookings: 0 } } });
    press('Закрыть филиал');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0][2]).toMatchObject({ branchIds: ['b1'] });
});

test.each([[200, { ok: true, data: { available: false, today: null, items: [] } }], [503, { ok: false }]])('nothing is offered by a server that cannot close branches (%s)', async (status, body) => {
    fetchMock.mockImplementation(async () => json(status, body));
    const { container } = render(<BranchClosuresPanel branches={branches} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
});

test.each(['ky', 'en'] as const)('%s has every text', async (locale) => {
    mockLocale = locale;
    render(<BranchClosuresPanel branches={branches} />);
    const panel = await screen.findByTestId('branch-closures');
    expect(panel.textContent).toContain(mockDictionaries[locale]['branchClosures.title']);
    expect(panel.textContent).not.toMatch(/branchClosures\./);
});
