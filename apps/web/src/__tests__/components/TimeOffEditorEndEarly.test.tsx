/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TimeOffEditor, { canEndEarly } from '@/components/scheduling/TimeOffEditor';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const today = '2026-12-18';
const sick = { id: 'sick', date_from: '2026-12-15', date_to: '2026-12-25', reason: 'больничный', created_at: null, cancelled_at: null, kind: 'absence' as const };
const rest = { ...sick, id: 'rest', date_to: '2026-12-17', ended_early: true };

type Reply = { status: number; body: unknown };
let replies: Reply[] = [];
const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    void url; void init;
    const reply = replies.shift() ?? { status: 200, body: { ok: true, data: { today, items: [rest] } } };
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body } as Response;
});

beforeEach(() => {
    replies = [];
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

test('«Выйти раньше» is offered only for an absence that began before today and is not over', () => {
    expect(canEndEarly(sick, today)).toBe(true);
    expect(canEndEarly({ ...sick, date_from: today }, today)).toBe(false);
    expect(canEndEarly({ ...sick, date_to: '2026-12-17' }, today)).toBe(false);
    expect(canEndEarly({ ...sick, cancelled_at: 'x' }, today)).toBe(false);
    expect(canEndEarly({ ...sick, kind: 'day_off' }, today)).toBe(false);
});

test('a started absence ends early after one confirmation; the rest is marked «Закончено раньше»', async () => {
    replies = [
        { status: 200, body: { ok: true, data: { today, items: [sick] } } },
        { status: 200, body: { ok: true, data: { ...rest, works_from: today } } },
    ];
    const changed = jest.fn(async () => undefined);
    render(<TimeOffEditor staffId="s1" onChanged={changed} />);
    // Started: no «Отменить отсутствие», only «Выйти раньше».
    fireEvent.click(await screen.findByRole('button', { name: 'Выйти раньше' }));
    expect(screen.queryByRole('button', { name: 'Отменить отсутствие' })).toBeNull();
    expect(screen.getByText(/отсутствие закончится вчера/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Да, выходит сегодня' }));
    await screen.findByText('Мастер работает с сегодняшнего дня. Запись открыта.');
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ id: 'sick', endEarly: true });
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
    await waitFor(() => expect(screen.getByText('Закончено раньше')).toBeTruthy());
    expect(changed).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Выйти раньше' })).toBeNull();
});
