/**
 * @jest-environment node
 *
 * The address search of the map (docs/MAP.md): what is asked of the free search, how often, and what is made of its answers.
 */
import { findAddressAt, findPlaces, naturalStreet, searchWords } from '@/lib/mapPlaces';
import { consumeRateLimitBudgets } from '@/lib/rateLimit';

jest.mock('next/cache', () => jest.requireActual('@/__tests__/helpers/nextCache').cacheLikeNext());
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ consumeRateLimitBudgets: jest.fn() }));

const OSH = { lat: 40.5146, lon: 72.803 };
const turn = jest.mocked(consumeRateLimitBudgets);
const fetchMock = jest.fn();
const answers: unknown[] = [];
const asked = () => fetchMock.mock.calls.map(([url]) => url as URL);

/** A building of the map as the search tells of it. */
const house = (road: string, number: string, over: Record<string, unknown> = {}) => ({
    lat: '40.5407', lon: '72.8026', category: 'building', name: '', boundingbox: ['40.5405', '40.5409', '72.8024', '72.8028'],
    address: { house_number: number, road, city: 'Ош' }, ...over,
});
const street = (road: string, over: Record<string, unknown> = {}) => ({
    lat: '40.55', lon: '72.78', category: 'highway', name: road, address: { road, city: 'Ош' }, ...over,
});

beforeEach(() => {
    answers.length = 0;
    fetchMock.mockReset().mockImplementation(async () => {
        const answer = answers.length ? answers.shift() : [];
        return typeof answer === 'number' ? { ok: false, status: answer } : { ok: true, status: 200, json: async () => answer };
    });
    global.fetch = fetchMock as never;
    turn.mockReset().mockResolvedValue([{ success: true, limit: 1, remaining: 0, reset: Date.now() }]);
});

describe('the words of an address', () => {
    test.each([
        ['г. Ош, ул. Навои, д. 5', 'Ош, Навои, 5'],
        ['ул. Масалиева, д. 30', 'Масалиева, 30'],
        ['Масалиев проспектиси, 30', 'Масалиев, 30'],
        ['Ош, мкр. Анар, 7', 'Ош, микрорайон Анар, 7'],
        ['Курманжан-Датка 250, 2 этаж', 'Курманжан-Датка 250'],
        ['ул. Ленина 205, кв. 12, 3-й этаж (вход со двора)', 'Ленина 205'],
        ['пр-т Чуй, 100, офис 4', 'Чуй, 100'],
        ['Навои көч., 5-үй', 'Навои, 5-үй'],
        ['  Келечек   базар ', 'Келечек базар'],
        // Nothing but the word itself: then it stays.
        ['улица', 'улица'],
    ])('%s → %s', (written, words) => {
        expect(searchWords(written)).toBe(words);
    });

    test('a street is called as people call it', () => {
        expect(naturalStreet('Курманжан Датка улица')).toBe('улица Курманжан Датка');
        expect(naturalStreet('Узгенская улица')).toBe('Узгенская улица');
        expect(naturalStreet('Улица Навои')).toBe('улица Навои');
        expect(naturalStreet('Анар микрорайон')).toBe('микрорайон Анар');
        expect(naturalStreet('Навои көчөсү')).toBe('Навои көчөсү');
    });
});

describe('a question to the search', () => {
    test('is asked near the place where the map looks and only in Kyrgyzstan, and does not name Kelchi from our own computers', async () => {
        answers.push([house('Масалиева улица', '30')]);
        expect(await findPlaces('ул. Масалиева, д. 30', OSH, 'ky')).toEqual([
            { address: 'Ош, улица Масалиева, 30', name: null, lat: 40.5407, lon: 72.8026, exact: true },
        ]);
        const [url] = asked();
        expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            q: 'масалиева, 30', countrycodes: 'kg', limit: '10', viewbox: '72.64,40.62,72.96,40.38', bounded: '1',
            format: 'jsonv2', addressdetails: '1', 'accept-language': 'ky,ru',
        });
        expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'User-Agent': 'address-search-dev' });
    });

    test('says who asks on the live site: the rules of the service demand it', async () => {
        const before = process.env.NODE_ENV;
        Object.assign(process.env, { NODE_ENV: 'production' });
        try {
            await findPlaces('Кто спрашивает 1', null, 'ru');
        } finally {
            Object.assign(process.env, { NODE_ENV: before });
        }
        expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toMatch(/^Kelchi \(\+https:\/\/[a-z.]+\)$/);
    });

    test('goes to the whole country when there is nothing near, and is not repeated for the same words', async () => {
        answers.push([], [house('проспект Чуй', '100', { lat: '42.87', lon: '74.61', address: { house_number: '100', road: 'проспект Чуй', city: 'город Бишкек' } })]);
        const first = await findPlaces('Чуй 100, Бишкек', OSH, 'ru');
        expect(first).toEqual([{ address: 'Бишкек, проспект Чуй, 100', name: null, lat: 42.87, lon: 74.61, exact: true }]);
        expect(asked().map((url) => url.searchParams.has('viewbox'))).toEqual([true, false]);

        // A map moved a little and other capitals are the same question.
        expect(await findPlaces('ЧУЙ 100,  Бишкек', { lat: 40.53, lon: 72.79 }, 'ru')).toEqual(first);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        await findPlaces('Чуй 100, Бишкек', OSH, 'en');
        expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    });

    test('waits for its turn: one a second for all people together', async () => {
        turn.mockResolvedValueOnce([{ success: false, limit: 1, remaining: 0, reset: Date.now() + 120 }]);
        const began = Date.now();
        await findPlaces('Очередь 1', null, 'ru');
        expect(turn).toHaveBeenCalledTimes(2);
        expect(turn).toHaveBeenCalledWith([{ key: 'map-places:turn', maxRequests: 1, windowMs: 1100 }]);
        expect(Date.now() - began).toBeGreaterThanOrEqual(100);
    });

    test('is not asked at all when the turn is too far off or nobody can tell whose it is', async () => {
        turn.mockResolvedValue([{ success: false, limit: 1, remaining: 0, reset: Date.now() + 60_000 }]);
        await expect(findPlaces('Далеко 1', null, 'ru')).rejects.toThrow('no turn');
        turn.mockResolvedValue([{ success: false, limit: 1, remaining: 0, reset: Date.now(), unavailable: true }]);
        await expect(findPlaces('Далеко 2', null, 'ru')).rejects.toThrow('no turn');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('a refusal of the service is told, and not kept as an answer', async () => {
        answers.push(429, [house('улица Навои', '5')]);
        await expect(findPlaces('Отказ 5', null, 'ru')).rejects.toThrow('429');
        expect(await findPlaces('Отказ 5', null, 'ru')).toHaveLength(1);
    });
});

describe('what is made of the answers', () => {
    test('for a house its street is an answer and the district is not, and the same place is named once', async () => {
        answers.push([
            { lat: '40.51', lon: '72.77', category: 'boundary', name: 'МТУ Курманжан-Датка', address: { quarter: 'МТУ Курманжан-Датка', city: 'Ош' } },
            street('Курманжан Датка улица'),
            street('Курманжан Датка улица', { lat: '40.52' }),
            house('Курманжан Датка улица', '250', { category: 'amenity', name: 'Факультет' }),
            house('Курманжан Датка улица', '250'),
        ]);
        expect(await findPlaces('Курманжан Датка 250', OSH, 'ru')).toEqual([
            { address: 'Ош, улица Курманжан Датка, 250', name: 'Факультет', lat: 40.5407, lon: 72.8026, exact: true },
            { address: 'Ош, улица Курманжан Датка', name: null, lat: 40.55, lon: 72.78, exact: false },
        ]);
    });

    test('a district without a number is shown, a town alone and what has no place are not', async () => {
        answers.push([
            { lat: '40.5188', lon: '72.7664', category: 'place', name: 'Микрорайон Анар', address: { neighbourhood: 'Микрорайон Анар', city: 'Ош' } },
            { lat: '40.5', lon: '72.8', category: 'place', name: 'Ош', address: { city: 'Ош' } },
            { lat: 'x', lon: '72.8', category: 'building', address: { road: 'улица' } },
            null,
        ]);
        expect(await findPlaces('мкр Анар', OSH, 'ru')).toEqual([
            { address: 'Ош, микрорайон Анар', name: null, lat: 40.5188, lon: 72.7664, exact: false },
        ]);
    });

    test('at most five places', async () => {
        answers.push(Array.from({ length: 9 }, (_, at) => house(`улица Номер ${at}`, '1')));
        expect(await findPlaces('Номер 1', OSH, 'ru')).toHaveLength(5);
    });
});

describe('the address of a point', () => {
    test('names the house only on the spot: the nearest one may be the neighbour', async () => {
        answers.push(house('Навои улица', '5'));
        expect(await findAddressAt({ lat: 40.540712, lon: 72.802601 }, 'ru')).toEqual([
            { address: 'Ош, улица Навои, 5', name: null, lat: 40.54071, lon: 72.8026, exact: true },
        ]);
        expect(Object.fromEntries(asked()[0].searchParams)).toMatchObject({ lat: '40.54071', lon: '72.8026', zoom: '18', layer: 'address' });

        answers.push(house('Навои улица', '5'));
        expect(await findAddressAt({ lat: 40.5415, lon: 72.8026 }, 'ru')).toEqual([
            { address: 'Ош, улица Навои', name: null, lat: 40.5415, lon: 72.8026, exact: false },
        ]);
    });

    test('is asked anew each time: where a person stands is not kept', async () => {
        answers.push(house('Навои улица', '5'), house('Навои улица', '5'));
        await findAddressAt({ lat: 40.5409, lon: 72.8027 }, 'ru');
        await findAddressAt({ lat: 40.5409, lon: 72.8027 }, 'ru');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('is empty where the map knows nothing', async () => {
        answers.push({ error: 'Unable to geocode' });
        expect(await findAddressAt({ lat: 41.1, lon: 74.2 }, 'ru')).toEqual([]);
    });
});
