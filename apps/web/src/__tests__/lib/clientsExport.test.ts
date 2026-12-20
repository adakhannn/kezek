import { clientsCsvRows, exportDay, loadClientsForExport } from '@/app/dashboard/clients/clientsExport';

const mockFetchClientsPage = jest.fn();
jest.mock('@/app/dashboard/clients/clientCardApi', () => ({ fetchClientsPage: (...args: unknown[]) => mockFetchClientsPage(...args) }));

const client = (n: number) => ({
    key: `k${n}`, kind: 'guest', name: `Client ${n}`, phone: '+996555000000', email: null,
    firstVisitAt: '2026-12-01T20:30:00Z', lastVisitAt: null, visits: 2, noShows: 0, cancellations: 1, spent: 1500, activePackages: 0,
});

describe('clients CSV export (audit P14)', () => {
    beforeEach(() => mockFetchClientsPage.mockReset());

    test('walks every page of the current search and sort', async () => {
        mockFetchClientsPage
            .mockResolvedValueOnce({ ok: true, data: { total: 150, items: Array.from({ length: 100 }, (_, i) => client(i)) } })
            .mockResolvedValueOnce({ ok: true, data: { total: 150, items: Array.from({ length: 50 }, (_, i) => client(100 + i)) } });
        const all = await loadClientsForExport({ bizId: 'biz', search: 'ali', sort: 'visits' });
        expect(all).toHaveLength(150);
        expect(mockFetchClientsPage).toHaveBeenNthCalledWith(2, { bizId: 'biz', search: 'ali', sort: 'visits', limit: 100, offset: 100 });
    });

    test('a failed page gives no file', async () => {
        mockFetchClientsPage.mockResolvedValueOnce({ ok: false, error: 'network' });
        await expect(loadClientsForExport({ bizId: 'biz', search: '', sort: 'lastVisit' })).resolves.toBeNull();
    });

    test('days are in the business time zone; numbers stay numbers', () => {
        expect(exportDay('2026-12-01T20:30:00Z', 'Asia/Bishkek')).toBe('2026-12-02');
        expect(exportDay(null, 'Asia/Bishkek')).toBe('');
        const [header, row] = clientsCsvRows([client(1) as never], ['Имя'], 'Asia/Bishkek');
        expect(header).toEqual(['Имя']);
        expect(row).toEqual(['Client 1', '+996555000000', '', '2026-12-02', '', 2, 0, 1, 1500, 0]);
    });
});
