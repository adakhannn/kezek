/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { failReply, fetchCalls, okReply, queuedFetch, supplyBoard, supplyItem } from '@/__tests__/helpers/supplyFixtures';
import StaffSuppliesClient from '@/app/staff/supplies/StaffSuppliesClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/staff/staffSelectionContext', () => ({ useSelectedStaffId: () => 'staff-1' }));

// The shopping of the fixtures is planned for 18 December 2026.
holdDate('2026-12-10T06:00:00Z');

const fetcher = queuedFetch(() => okReply(supplyBoard()));

beforeEach(() => {
    fetcher.replies.length = 0;
    fetcher.mock.mockClear();
    global.fetch = fetcher.mock as unknown as typeof fetch;
});

const own = supplyItem({ id: 'own', name: 'Лак', isOwn: true, urgency: 'out' });
const colleague = supplyItem({ id: 'col', name: 'Перчатки', createdByName: 'Бека', requestersCount: 2 });

test('the list with urgency and requesters; own items can be edited and removed, others get «Тоже нужно»', async () => {
    fetcher.replies.push(okReply(supplyBoard({ items: [colleague, own] })));
    render(<StaffSuppliesClient />);
    expect(await screen.findByText('Лак')).toBeTruthy();
    expect(fetcher.mock.mock.calls[0][0]).toBe('/api/staff/me/supplies');
    expect((fetcher.mock.mock.calls[0][1] as RequestInit).headers).toEqual({ 'x-kezek-staff-id': 'staff-1' });
    expect(screen.getByText('Закупка: Пт, 18 дек.')).toBeTruthy();
    expect(screen.getByText('2 пункта')).toBeTruthy();
    // «Закончилось» first, then by time.
    const rows = screen.getAllByRole('listitem');
    expect(rows[0].textContent).toContain('Лак');
    expect(within(rows[0]).getByText('Закончилось')).toBeTruthy();
    expect(within(rows[1]).getByText('просили 2 человека')).toBeTruthy();
    expect(within(rows[0]).getByRole('button', { name: 'Изменить' })).toBeTruthy();
    expect(within(rows[0]).getByRole('button', { name: 'Удалить' })).toBeTruthy();
    expect(within(rows[1]).getByRole('button', { name: 'Тоже нужно' })).toBeTruthy();
    expect(within(rows[1]).queryByRole('button', { name: 'Удалить' })).toBeNull();
});

test('add: a duplicate offers «Тоже нужно», which adds the master to the requesters', async () => {
    fetcher.replies.push(okReply(supplyBoard({ items: [colleague] })));
    render(<StaffSuppliesClient />);
    fireEvent.click(await screen.findByTestId('supplies-add'));
    fireEvent.change(screen.getByTestId('supply-form-name'), { target: { value: 'перчатки' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Закончилось' }));
    fetcher.replies.push(failReply(409, 'supply_duplicate', { item: colleague }), okReply(supplyBoard({ items: [colleague] })));
    fireEvent.click(screen.getByTestId('supply-form-submit'));
    expect(await screen.findByText('«Перчатки» уже в списке')).toBeTruthy();
    fetcher.replies.push(okReply({ item: { ...colleague, requestersCount: 3 } }), okReply(supplyBoard({ items: [{ ...colleague, requestersCount: 3 }] })));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Тоже нужно' }));
    expect(await screen.findByText('Отметили, что вам тоже нужно: Перчатки')).toBeTruthy();
    const calls = fetchCalls(fetcher.mock);
    expect(calls.find((c) => c.url === '/api/staff/me/supplies/items')?.body).toEqual({ branchId: 'b1', name: 'перчатки', qty: null, note: null, urgency: 'out' });
    expect(calls.find((c) => c.url.endsWith('/also'))).toEqual({ url: '/api/staff/me/supplies/items/col/also', method: 'POST', body: { urgency: 'out' } });
});

test('a refused add keeps the form open with the reason', async () => {
    render(<StaffSuppliesClient />);
    fireEvent.click(await screen.findByTestId('supplies-add'));
    fireEvent.click(screen.getByTestId('supply-form-submit'));
    expect(screen.getByText('Укажите, что купить')).toBeTruthy();
    fireEvent.change(screen.getByTestId('supply-form-name'), { target: { value: 'Ацетон' } });
    fetcher.replies.push(failReply(409, 'supply_limit', { limit: 200 }));
    fireEvent.click(screen.getByTestId('supply-form-submit'));
    expect((await screen.findAllByText('В списке уже 200 пунктов — больше добавить нельзя.')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('supply-form-name')).toBeTruthy();
});

test('remove shows «Отменить», which restores the item', async () => {
    fetcher.replies.push(okReply(supplyBoard({ items: [own] })));
    render(<StaffSuppliesClient />);
    fetcher.replies.push(okReply({ item: { ...own, status: 'removed' }, replayed: false }), okReply(supplyBoard({ items: [{ ...own, status: 'removed' }] })));
    fireEvent.click(await screen.findByTestId('supply-action-remove-own'));
    expect(await screen.findByText('Удалено: Лак')).toBeTruthy();
    expect(await screen.findByText('Удалённые')).toBeTruthy();
    fetcher.replies.push(okReply({ item: own, replayed: false }), okReply(supplyBoard({ items: [own] })));
    fireEvent.click(screen.getByTestId('supplies-undo'));
    await waitFor(() => expect(screen.queryByText('Удалённые')).toBeNull());
    const statuses = fetchCalls(fetcher.mock).filter((c) => c.url.endsWith('/status')).map((c) => (c.body as { status: string }).status);
    expect(statuses).toEqual(['removed', 'pending']);
});

test('read-only when the business turned adding off; «Идёт закупка» while shopping', async () => {
    fetcher.replies.push(okReply(supplyBoard({ canAdd: false, items: [own], round: { ...supplyBoard().board.round, status: 'shopping' } })));
    render(<StaffSuppliesClient />);
    expect(await screen.findByText('Добавлять в список сейчас может только руководитель.')).toBeTruthy();
    expect(screen.getByText('Идёт закупка')).toBeTruthy();
    expect(screen.queryByTestId('supplies-add')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Удалить' })).toBeNull();
});

test('a branch picker only for several branches; the feature off hides the page', async () => {
    fetcher.replies.push(okReply(supplyBoard({}, { branches: [{ id: 'b1', name: 'Центр', isActive: true }, { id: 'b2', name: 'Юг', isActive: true }] })));
    const { unmount } = render(<StaffSuppliesClient />);
    const picker = await screen.findByTestId('supplies-branches');
    fireEvent.change(picker, { target: { value: 'b2' } });
    await waitFor(() => expect(fetcher.mock.mock.calls.at(-1)?.[0]).toBe('/api/staff/me/supplies?branchId=b2'));
    unmount();
    fetcher.replies.push(failReply(503, 'service_unavailable'));
    render(<StaffSuppliesClient />);
    expect(await screen.findByText('Закупки пока недоступны')).toBeTruthy();
});

test('polls every 15 s while shopping', async () => {
    jest.useFakeTimers();
    try {
        const shopping = okReply(supplyBoard({ round: { ...supplyBoard().board.round, status: 'shopping' } }));
        fetcher.replies.push(shopping);
        render(<StaffSuppliesClient />);
        await act(async () => { await Promise.resolve(); });
        expect(await screen.findByText('Идёт закупка')).toBeTruthy();
        const before = fetcher.mock.mock.calls.length;
        fetcher.replies.push(shopping);
        await act(async () => { jest.advanceTimersByTime(15_000); });
        expect(fetcher.mock.mock.calls.length).toBe(before + 1);
    } finally {
        jest.useRealTimers();
    }
});
