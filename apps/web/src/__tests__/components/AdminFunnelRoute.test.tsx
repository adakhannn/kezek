/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import FunnelAnalyticsClient, { defaultFunnelPeriod } from '@/app/admin/funnel-analytics/FunnelAnalyticsClient';

const fetchMock = jest.fn();

beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
    fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, data: {
            funnel: [],
            summary: { totalViews: 0, totalBookings: 0, overallConversionRate: 0, totalEvents: 0 },
        } }),
    });
});

const { startDate, endDate } = defaultFunnelPeriod();
const period = `startDate=${startDate}&endDate=${endDate}`;

it('the default period is the last 30 Bishkek days, today included', () => {
    // 13 Dec 20:30 UTC is already 14 Dec in Bishkek (UTC+6).
    expect(defaultFunnelPeriod(new Date('2026-12-13T20:30:00Z'))).toEqual({ startDate: '2026-11-15', endDate: '2026-12-14' });
    expect(defaultFunnelPeriod(new Date('2026-03-01T05:00:00Z'))).toEqual({ startDate: '2026-01-31', endDate: '2026-03-01' });
});

it('loads the global funnel for the last 30 days from the actual Next admin API route', async () => {
    render(<FunnelAnalyticsClient />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/admin/api/funnel-analytics?${period}`, { cache: 'no-store' }));
    expect(await screen.findByRole('heading', { name: 'Воронка конверсии' })).toBeTruthy();
});

it('keeps source filtering on that same route', async () => {
    render(<FunnelAnalyticsClient />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'quickdesk' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/admin/api/funnel-analytics?${period}&source=quickdesk`, { cache: 'no-store' }));
});
