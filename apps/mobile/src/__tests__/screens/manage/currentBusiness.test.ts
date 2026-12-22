import { apiRequest } from '../../../lib/api';
import { ensureCurrentBusiness, resetCurrentBusiness } from '../../../screens/manage/currentBusiness';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
    api.mockReset();
    resetCurrentBusiness();
});

test('the next choice is sent only after the previous one is answered: the last chosen business wins on the server', async () => {
    const sent: { bizId: string; answer: (value: unknown) => void }[] = [];
    api.mockImplementation((_endpoint, options) => new Promise((resolve) => {
        sent.push({ bizId: (JSON.parse(String(options?.body)) as { bizId: string }).bizId, answer: resolve as (value: unknown) => void });
    }));

    const first = ensureCurrentBusiness('biz-1');
    const second = ensureCurrentBusiness('biz-2');
    await flush();
    expect(sent.map((item) => item.bizId)).toEqual(['biz-1']);

    sent[0].answer({ ok: true });
    await first;
    await flush();
    expect(sent.map((item) => item.bizId)).toEqual(['biz-1', 'biz-2']);
    sent[1].answer({ ok: true });
    await second;
});

test('a failed choice does not stop the next one', async () => {
    api.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true });
    const first = ensureCurrentBusiness('biz-1');
    const second = ensureCurrentBusiness('biz-2');
    await expect(first).rejects.toThrow('offline');
    await expect(second).resolves.toBeUndefined();
});
