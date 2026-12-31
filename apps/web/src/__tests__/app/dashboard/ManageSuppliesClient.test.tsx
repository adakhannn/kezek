/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { failReply, fetchCalls, okReply, queuedFetch, supplyBoard, supplyItem } from '@/__tests__/helpers/supplyFixtures';
import ManageSuppliesClient from '@/app/dashboard/supplies/ManageSuppliesClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

// The shopping of the fixtures is planned for December 2026.
holdDate('2026-12-10T06:00:00Z');

const base = supplyBoard({ canManage: true });
const round = base.board.round;
const managerBoard = (patch: Parameters<typeof supplyBoard>[0] = {}, response: Parameters<typeof supplyBoard>[1] = {}) =>
    supplyBoard({ canManage: true, ...patch }, response);
const fetcher = queuedFetch(() => okReply(managerBoard()));

beforeEach(() => {
    fetcher.replies.length = 0;
    fetcher.mock.mockClear();
    global.fetch = fetcher.mock as unknown as typeof fetch;
});

const gloves = supplyItem({ id: 'g', name: 'Перчатки', urgency: 'out' });
const foil = supplyItem({ id: 'f', name: 'Фольга' });

test('the open list: counts, branch picker with closed branches, start shopping', async () => {
    fetcher.replies.push(okReply(managerBoard({ items: [foil, gloves] }, {
        branches: [{ id: 'b1', name: 'Центр', isActive: true }, { id: 'b2', name: 'Юг', isActive: false }],
    })));
    render(<ManageSuppliesClient />);
    expect(await screen.findByText('2 пункта · закончилось: 1')).toBeTruthy();
    expect(fetcher.mock.mock.calls[0][0]).toBe('/api/dashboard/supplies');
    expect(screen.getByRole('option', { name: 'Юг (закрыт)' })).toBeTruthy();
    expect(screen.getByText('Собираем список')).toBeTruthy();
    const shopping = managerBoard({ items: [foil, gloves], round: { ...round, status: 'shopping' } });
    fetcher.replies.push(okReply({ round: shopping.board.round }), okReply(shopping));
    fireEvent.click(screen.getByTestId('supplies-start'));
    expect(await screen.findByText('Закупка началась. Отмечайте купленное.')).toBeTruthy();
    expect(fetchCalls(fetcher.mock).find((c) => c.url.endsWith('/round/start'))?.body).toEqual({ branchId: 'b1', roundId: 'r1' });
    expect(screen.getByText('Список закупки')).toBeTruthy();
    expect(screen.getByTestId('supplies-summary').textContent).toBe('Куплено 0 из 2 · закончилось: 1');
});

test('start is off with an empty list', async () => {
    render(<ManageSuppliesClient />);
    expect((await screen.findByTestId('supplies-start')).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Список пуст')).toBeTruthy();
});

test('checklist: a tick marks bought at once, «Не нашёл» and remove with «Отменить»', async () => {
    const shopping = (items = [foil, gloves]) => okReply(managerBoard({ items, round: { ...round, status: 'shopping' } }));
    fetcher.replies.push(shopping());
    render(<ManageSuppliesClient />);
    const check = await screen.findByTestId('supply-check-f');
    let resolveMark: () => void = () => {};
    fetcher.mock.mockImplementationOnce(() => new Promise((resolve) => {
        resolveMark = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: { item: { ...foil, status: 'bought' }, replayed: false } }), headers: { get: () => null } } as unknown as Response);
    }));
    fireEvent.click(check);
    // Shown before the server answers.
    expect((screen.getByTestId('supply-check-f') as HTMLInputElement).checked).toBe(true);
    fetcher.replies.push(shopping([{ ...foil, status: 'bought' }, gloves]));
    await waitFor(() => expect(fetcher.mock.mock.calls.length).toBe(2));
    resolveMark();
    await waitFor(() => expect(within(screen.getByTestId('supply-item-f')).getByText('Куплено')).toBeTruthy());

    fetcher.replies.push(okReply({ item: { ...gloves, status: 'not_found' }, replayed: false }), shopping([{ ...foil, status: 'bought' }, { ...gloves, status: 'not_found' }]));
    fireEvent.click(screen.getByTestId('supply-action-not_found-g'));
    await waitFor(() => expect(within(screen.getByTestId('supply-item-g')).getByText('Не нашли')).toBeTruthy());

    fetcher.replies.push(okReply({ item: { ...gloves, status: 'removed' }, replayed: false }), shopping([{ ...foil, status: 'bought' }, { ...gloves, status: 'removed' }]));
    fireEvent.click(screen.getByTestId('supply-action-remove-g'));
    expect(await screen.findByText('Удалено: Перчатки')).toBeTruthy();
    fetcher.replies.push(okReply({ item: gloves, replayed: false }), shopping([{ ...foil, status: 'bought' }, gloves]));
    fireEvent.click(screen.getByTestId('supplies-undo'));
    await waitFor(() => expect(screen.queryByText('Удалённые')).toBeNull());
    // Sent one at a time, in the order they were made.
    const statuses = () => fetchCalls(fetcher.mock).filter((c) => c.url.endsWith('/status')).map((c) => (c.body as { status: string }).status);
    await waitFor(() => expect(statuses()).toEqual(['bought', 'not_found', 'removed', 'pending']));
});

test('a refused mark shows the reason and reads the list again', async () => {
    fetcher.replies.push(okReply(managerBoard({ items: [foil], round: { ...round, status: 'shopping' } })));
    render(<ManageSuppliesClient />);
    fetcher.replies.push(failReply(409, 'supply_round_done'), okReply(managerBoard()));
    fireEvent.click(await screen.findByTestId('supply-check-f'));
    expect(await screen.findByText('Эта закупка уже завершена. Список обновлён.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('supply-item-f')).toBeNull());
});

test('finish: the next date is prefilled from suggestedNextDate, the amount accepts «1 250,50», carried count', async () => {
    const shopping = managerBoard({ items: [{ ...foil, status: 'bought' }, gloves], round: { ...round, status: 'shopping', suggestedNextDate: '2026-12-25' } });
    fetcher.replies.push(okReply(shopping));
    render(<ManageSuppliesClient />);
    fireEvent.click(await screen.findByTestId('supplies-finish'));
    expect(screen.getByText('В следующую закупку перейдёт 1 пункт')).toBeTruthy();
    const date = screen.getByTestId('supplies-finish-date') as HTMLInputElement;
    expect(date.value).toBe('2026-12-25');
    expect(date.min).toBe('2026-12-10');
    fireEvent.change(screen.getByTestId('supplies-finish-amount'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByTestId('supplies-finish-submit'));
    expect(screen.getByText('Введите сумму от 0 до 10 000 000')).toBeTruthy();
    fireEvent.change(screen.getByTestId('supplies-finish-amount'), { target: { value: '1 250,50' } });
    fetcher.replies.push(okReply({ finishedRound: {}, round: { ...round, id: 'r2' }, carried: 1, repeat: false }), okReply(managerBoard({ items: [{ ...gloves, carried: true }] })));
    fireEvent.click(screen.getByTestId('supplies-finish-submit'));
    expect(await screen.findByText('Закупка завершена. Перенесён 1 пункт')).toBeTruthy();
    expect(fetchCalls(fetcher.mock).find((c) => c.url.endsWith('/round/finish'))?.body).toEqual({ branchId: 'b1', roundId: 'r1', totalAmount: 1250.5, nextDate: '2026-12-25' });
    expect(within(screen.getByTestId('supply-item-g')).getByText('Перенесено')).toBeTruthy();
});

test('stop shopping after a confirmation; date and note; settings toggles', async () => {
    fetcher.replies.push(okReply(managerBoard({ items: [foil], round: { ...round, status: 'shopping' } })));
    render(<ManageSuppliesClient />);
    fireEvent.click(await screen.findByTestId('supplies-stop'));
    expect(screen.getByText('Отменить закупку?')).toBeTruthy();
    fetcher.replies.push(okReply({ round }), okReply(managerBoard({ items: [foil] })));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Отменить закупку' }));
    expect(await screen.findByText('Закупка отменена, отметки сохранены')).toBeTruthy();

    fireEvent.click(screen.getByTestId('supplies-edit-round'));
    fireEvent.change(screen.getByTestId('supplies-round-date'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByTestId('supplies-round-note'), { target: { value: ' Рынок ' } });
    fetcher.replies.push(okReply({ round: { ...round, plannedDate: '2026-12-20' } }), okReply(managerBoard({ items: [foil], round: { ...round, plannedDate: '2026-12-20' } })));
    fireEvent.click(screen.getByTestId('supplies-round-save'));
    expect(await screen.findByText('Закупка: Вс, 20 дек.')).toBeTruthy();
    expect(fetchCalls(fetcher.mock).find((c) => c.url.endsWith('/round') && c.method === 'PATCH')?.body)
        .toEqual({ branchId: 'b1', roundId: 'r1', plannedDate: '2026-12-20', note: 'Рынок' });

    fetcher.replies.push(okReply({ settings: { staffCanAdd: false, notifyOut: true, notifyReminders: true } }));
    fireEvent.click(screen.getByTestId('supplies-staff-can-add'));
    await waitFor(() => expect(fetchCalls(fetcher.mock).find((c) => c.url.endsWith('/settings'))).toEqual({
        url: '/api/dashboard/supplies/settings', method: 'PUT', body: { staffCanAdd: false },
    }));
});

test('an inactive branch is read-only; history links to the branch', async () => {
    fetcher.replies.push(okReply(managerBoard({ items: [foil] }, { branches: [{ id: 'b1', name: 'Центр', isActive: false }] })));
    render(<ManageSuppliesClient />);
    expect(await screen.findByText('Филиал закрыт — список только для просмотра.')).toBeTruthy();
    expect(screen.queryByTestId('supplies-start')).toBeNull();
    expect(screen.queryByTestId('supply-action-remove-f')).toBeNull();
    expect(screen.getByTestId('supplies-history-link').getAttribute('href')).toBe('/dashboard/supplies/history?branchId=b1');
});

test('forbidden and hidden states', async () => {
    fetcher.replies.push(failReply(403, 'forbidden'));
    const { unmount } = render(<ManageSuppliesClient />);
    expect(await screen.findByText('Закупки видит владелец бизнеса')).toBeTruthy();
    unmount();
    fetcher.replies.push(failReply(404, 'internal'));
    render(<ManageSuppliesClient />);
    expect(await screen.findByText('Закупки пока недоступны')).toBeTruthy();
});
