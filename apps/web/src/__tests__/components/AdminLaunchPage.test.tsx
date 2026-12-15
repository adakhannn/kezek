/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import LaunchClient from '@/app/admin/analytics/LaunchClient';

const fetchMock = jest.fn();
const report = (overrides: Record<string, unknown> = {}) => ({
    period: { from: '2026-12-07', to: '2026-12-13', tz: 'Asia/Bishkek', days: 7 },
    applications: { total: 3, pending: 2, approved: 1, rejected: 0 },
    clientAccounts: 5,
    bookings: { created: 9, online: 4, staffMade: 3, done: 6, noShow: 1 },
    businesses: { approved: 4, active: 2, quietTotal: 1, quiet: [{ id: 'biz-quiet', name: 'Тихий салон', slug: 'quiet', approvedAt: '2026-11-01T10:00:00Z' }] },
    byDay: [
        { date: '2026-12-12', applications: 0, clientAccounts: 1, bookingsCreated: 2, online: 1, staffMade: 1, done: 1, noShow: 0 },
        { date: '2026-12-13', applications: 1, clientAccounts: 2, bookingsCreated: 3, online: 1, staffMade: 1, done: 2, noShow: 1 },
    ],
    health: { outboxStuck: 0, outboxFailed24h: 1, cronFailed24h: 0, api5xx24h: 2 },
    ...overrides,
});

beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: report() }) });
});

it('shows the 7-day launch numbers, the quiet businesses with an admin link and the health counters', async () => {
    render(<LaunchClient />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/admin/api/analytics/launch?days=7', { cache: 'no-store' }));
    expect(await screen.findByText('Заявки бизнесов')).toBeTruthy();
    expect(screen.getByText('ждут 2 · одобрено 1 · отклонено 0')).toBeTruthy();
    expect(screen.getByText('онлайн 4 · на месте 3')).toBeTruthy();
    expect(screen.getByText('источник неизвестен для старых записей: 2')).toBeTruthy();
    expect(screen.getByText('не пришли: 1')).toBeTruthy();
    expect(screen.getByText('из 4 одобренных, за последние 7 дней')).toBeTruthy();
    const open = screen.getByRole('link', { name: 'Открыть' });
    expect(open.getAttribute('href')).toBe('/admin/businesses/biz-quiet');
    expect(screen.getByText('Тихий салон')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Подробнее' }).map((link) => link.getAttribute('href')))
        .toEqual(['/admin/system-health', '/admin/system-health', '/admin/health-check', '/admin/monitoring']);
    expect(screen.getAllByText('В порядке')).toHaveLength(2);
    // newest day first
    const rows = screen.getAllByRole('row');
    expect(rows[1].textContent).toContain('13');
});

it('switches to 30 days', async () => {
    render(<LaunchClient />);
    await screen.findByText('Заявки бизнесов');
    fireEvent.click(screen.getByRole('radio', { name: '30 дней' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/admin/api/analytics/launch?days=30', { cache: 'no-store' }));
});

it('shows the error with a retry', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ ok: false, error: 'service_unavailable', message: 'Не удалось проверить права доступа' }) });
    render(<LaunchClient />);
    expect(await screen.findByText('Не удалось проверить права доступа')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    expect(await screen.findByText('Заявки бизнесов')).toBeTruthy();
});

it('says when every approved business worked', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: report({ businesses: { approved: 4, active: 4, quietTotal: 0, quiet: [] } }) }) });
    render(<LaunchClient />);
    expect(await screen.findByText('Все одобренные бизнесы работали за последние 14 дней.')).toBeTruthy();
});
