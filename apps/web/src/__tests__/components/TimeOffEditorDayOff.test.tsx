/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TimeOffEditor from '@/components/scheduling/TimeOffEditor';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const items = [
    { id: 'a', date_from: '2026-12-15', date_to: '2026-12-15', reason: null, created_at: null, cancelled_at: null, kind: 'day_off' },
    { id: 'b', date_from: '2026-12-21', date_to: '2026-12-25', reason: 'отпуск', created_at: null, cancelled_at: null, kind: 'absence' },
    { id: 'c', date_from: '2026-12-28', date_to: '2026-12-28', reason: null, created_at: null, cancelled_at: null },
];

type Reply = { status: number; body: unknown };
let replies: Reply[] = [];
const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    void url; void init;
    const reply = replies.shift() ?? { status: 200, body: { ok: true, data: { today: '2026-12-09', items } } };
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body } as Response;
});

beforeEach(() => {
    replies = [];
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

async function fillAndReview() {
    render(<TimeOffEditor staffId="s1" onChanged={async () => undefined} />);
    await screen.findByText(/отпуск/);
    const [from, to] = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    fireEvent.change(from, { target: { value: '2026-12-17' } });
    fireEvent.change(to, { target: { value: '2026-12-18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить отсутствие' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Подтвердить отсутствие' }));
}

test('marks a picked day off apart from absences (old answers without kind are absences)', async () => {
    render(<TimeOffEditor staffId="s1" onChanged={async () => undefined} />);
    await screen.findByText(/отпуск/);
    const kinds = Array.from(document.querySelectorAll('[data-kind]')).map((node) => [node.getAttribute('data-kind'), node.textContent]);
    expect(kinds).toEqual([['day_off', 'Выбранный выходной'], ['absence', 'Отсутствие'], ['absence', 'Отсутствие']]);
});

test('409 day_off_occupied asks to confirm over the rule, then sends confirmOverRule', async () => {
    replies = [
        { status: 200, body: { ok: true, data: { today: '2026-12-09', items } } },
        { status: 409, body: { ok: false, error: 'day_off_occupied', message: 'x', details: { days: [
            { date: '2026-12-17', occupants: [{ staffId: 's2', name: 'Бека', kind: 'picked', branchId: 'b2', branchName: 'Юг', forced: false }] },
        ] } } },
    ];
    await fillAndReview();
    const box = await screen.findByTestId('absence-over-rule');
    expect(box.textContent).toContain('Дни уже заняты');
    expect(box.textContent).toContain('Выбрал: Бека (Юг)');
    fireEvent.click(screen.getByRole('button', { name: 'Назначить сверх правила' }));
    await waitFor(() => expect(screen.getByText('Отсутствие назначено. Запись на эти даты закрыта.')).toBeTruthy());
    const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String((posts[0][1] as RequestInit).body))).toEqual({ from: '2026-12-17', to: '2026-12-18', reason: '' });
    expect(JSON.parse(String((posts[1][1] as RequestInit).body))).toEqual({ from: '2026-12-17', to: '2026-12-18', reason: '', confirmOverRule: true });
});

test('409 day_off_overlap names the picked day', async () => {
    replies = [
        { status: 200, body: { ok: true, data: { today: '2026-12-09', items } } },
        { status: 409, body: { ok: false, error: 'day_off_overlap', message: 'x', details: { days: ['2026-12-17'] } } },
    ];
    await fillAndReview();
    expect(await screen.findByText(/У мастера выбранный выходной: чт, 17 декабря\. Сначала снимите его\./)).toBeTruthy();
});
