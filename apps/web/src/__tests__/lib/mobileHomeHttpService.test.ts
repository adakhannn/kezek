/** GET /api/mobile/home: what it asks the kept readings for and how long the CDN keeps the answer. */
import { loadMobileHome } from '@/lib/homeCatalog';
import { runMobileHomeHttp } from '@/lib/mobileHomeHttpService';

jest.mock('@/lib/homeCatalog', () => ({ loadMobileHome: jest.fn() }));

const HOME = { total: 1, salons: [], queues: [], kinds: [], facts: { queueExists: false, free: true } };
const get = (query = '') => runMobileHomeHttp(new Request(`http://localhost/api/mobile/home${query}`));

beforeEach(() => {
    jest.clearAllMocks();
    (loadMobileHome as jest.Mock).mockResolvedValue(HOME);
});

test('the first page of everything by default, kept by the CDN for everybody', async () => {
    const response = await get();
    expect(loadMobileHome).toHaveBeenCalledWith({ audience: null, q: '', cat: null, page: 1 });
    await expect(response.json()).resolves.toEqual({ ok: true, data: HOME });
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=120');
});

test('the filters; what cannot be a filter is none', async () => {
    await get(`?audience=women&q=${encodeURIComponent(` ${'я'.repeat(250)} `)}&cat=massazh&page=3`);
    expect(loadMobileHome).toHaveBeenLastCalledWith({ audience: 'women', q: 'я'.repeat(200), cat: 'massazh', page: 3 });
    await get('?cat=../x&page=-5');
    expect(loadMobileHome).toHaveBeenLastCalledWith({ audience: null, q: '', cat: null, page: 1 });
    await get('?page=1e9');
    expect(loadMobileHome).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    await get('?page=999999');
    expect(loadMobileHome).toHaveBeenLastCalledWith(expect.objectContaining({ page: 100 }));
});

test('a wrong side is refused, a failed list is not kept', async () => {
    const wrong = await get('?audience=kids');
    expect(wrong.status).toBe(400);
    await expect(wrong.json()).resolves.toMatchObject({ ok: false, error: 'invalid_audience' });
    expect(loadMobileHome).not.toHaveBeenCalled();
    (loadMobileHome as jest.Mock).mockRejectedValue(new Error('down'));
    await expect(get()).rejects.toThrow('down');
});
