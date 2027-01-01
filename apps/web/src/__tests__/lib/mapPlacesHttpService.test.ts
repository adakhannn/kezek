/** @jest-environment node */
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { logError, logWarn } from '@/lib/log';
import { findAddressAt, findPlaces } from '@/lib/mapPlaces';
import { runMapPlacesHttp } from '@/lib/mapPlacesHttpService';

jest.mock('@/lib/authBiz', () => ({
    BizAccessError: jest.requireActual('@/lib/authDiagnostics').BizAccessError,
    getBizContextForManagers: jest.fn(),
}));
jest.mock('@/lib/adminHttpAccess', () => ({ requireCurrentSuperAdmin: jest.fn() }));
jest.mock('@/lib/mapPlaces', () => ({ findPlaces: jest.fn(), findAddressAt: jest.fn() }));
jest.mock('@/lib/serverMessages', () => ({ ...jest.requireActual('@/lib/serverMessages'), requestLocale: async () => 'ky' }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logWarn: jest.fn(), logError: jest.fn() }));

const place = { address: 'Ош, улица Навои, 5', name: null, lat: 40.5, lon: 72.8, exact: true };
const ask = async (query: string) => {
    const response = await runMapPlacesHttp(new Request(`https://kelchi.test/api/map/places?${query}`));
    return { status: response.status, body: await response.json() };
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: 'biz' } as never);
    jest.mocked(findPlaces).mockResolvedValue([place]);
    jest.mocked(findAddressAt).mockResolvedValue([place]);
});

test('finds places for the words near the point of the map, in the language of the person', async () => {
    expect(await ask('q=%20Навои%205%20&lat=40.51&lon=72.8')).toEqual({ status: 200, body: { ok: true, data: { places: [place] } } });
    expect(findPlaces).toHaveBeenCalledWith('Навои 5', { lat: 40.51, lon: 72.8 }, 'ky');

    // A map that looks at another country: then the whole of Kyrgyzstan.
    await ask('q=Навои 5&lat=55.7&lon=37.6');
    expect(findPlaces).toHaveBeenLastCalledWith('Навои 5', null, 'ky');
});

test('without words the address of the point', async () => {
    expect((await ask('lat=40.51&lon=72.8')).body.data.places).toEqual([place]);
    expect(findAddressAt).toHaveBeenCalledWith({ lat: 40.51, lon: 72.8 }, 'ky');
    expect(findPlaces).not.toHaveBeenCalled();
});

test.each(['', 'q=ab&lat=40.5&lon=72.8', `q=${'а'.repeat(201)}`, 'lat=40.5', 'lat=55.7&lon=37.6', 'lat=x&lon=72.8'])('«%s» is not a question', async (query) => {
    expect((await ask(query)).status).toBe(400);
    expect(findPlaces).not.toHaveBeenCalled();
    expect(findAddressAt).not.toHaveBeenCalled();
});

test('a stranger does not use up the search; the super administrator without a business may ask', async () => {
    jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS', 'no business'));
    jest.mocked(requireCurrentSuperAdmin).mockResolvedValueOnce({ ok: false, response: createErrorResponse('forbidden', 'Доступ запрещен', undefined, 403) });
    expect((await ask('q=Навои 5')).status).toBe(403);
    expect(findPlaces).not.toHaveBeenCalled();

    jest.mocked(requireCurrentSuperAdmin).mockResolvedValueOnce({ ok: true } as never);
    expect((await ask('q=Навои 5')).status).toBe(200);

    jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NOT_AUTHENTICATED', 'sign in'));
    await expect(ask('q=Навои 5')).rejects.toThrow('sign in');
    expect(requireCurrentSuperAdmin).toHaveBeenCalledTimes(2);
});

test('a search that does not answer is told as such, and is no failure of ours', async () => {
    jest.mocked(findPlaces).mockRejectedValue(new Error('429'));
    const { status, body } = await ask('q=Навои 5');
    expect(status).toBe(503);
    expect(body).toMatchObject({ ok: false, error: 'service_unavailable', message: expect.stringContaining('Поиск') });
    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
});
