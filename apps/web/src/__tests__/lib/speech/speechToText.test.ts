import { POST, GET } from '@/app/api/public/assistant/voice/route';
import { checkRateLimit, consumeRateLimitBudgets, getTrustedRateLimitIdentifier } from '@/lib/rateLimit';
import { SPEECH_LIMITS, speechToText } from '@/lib/speech/speechToText';

/* Voice in the booking chats (docs/assistant/ASSISTANT.md, «Голосовые сообщения»). */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ checkRateLimit: jest.fn(), consumeRateLimitBudgets: jest.fn(), getTrustedRateLimitIdentifier: jest.fn() }));
jest.mock('@/lib/assistant/clientAssistantConfig', () => ({ ...jest.requireActual('@/lib/assistant/clientAssistantConfig'), clientAssistantEnabled: () => true }));

const fetchMock = jest.fn();
const heard = (text: string, language = 'rus') => ({ ok: true, json: async () => ({ text, language_code: language }) });
const record = (body: BodyInit | null = new Uint8Array([1, 2, 3]), type = 'audio/webm') =>
    new Request('http://localhost/api/public/assistant/voice', { method: 'POST', headers: { 'content-type': type }, body });

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.ELEVENLABS_API_KEY = 'test';
    jest.mocked(checkRateLimit).mockResolvedValue({ success: true } as never);
    jest.mocked(consumeRateLimitBudgets).mockResolvedValue([{ success: true }, { success: true }] as never);
    jest.mocked(getTrustedRateLimitIdentifier).mockReturnValue('10.0.0.1');
});
afterAll(() => { delete process.env.ELEVENLABS_API_KEY; });

test('speech taken for a neighbouring language is asked again as Kyrgyz', async () => {
    fetchMock.mockResolvedValueOnce(heard('ертең', 'kaz')).mockResolvedValueOnce(heard('эртең чачымды кырктырайын', 'kir'));
    expect(await speechToText(new Blob(['x']))).toBe('эртең чачымды кырктырайын');
    expect((fetchMock.mock.calls[1][1].body as FormData).get('language_code')).toBe('kir');
    fetchMock.mockResolvedValueOnce(heard('Запишите  меня'));
    expect(await speechToText(new Blob(['x']))).toBe('Запишите меня');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    expect(await speechToText(new Blob(['x']))).toBeNull();
});

test('off without the key', async () => {
    expect(await (await GET()).json()).toMatchObject({ enabled: true });
    delete process.env.ELEVENLABS_API_KEY;
    expect(await (await GET()).json()).toMatchObject({ enabled: false });
    expect(await (await POST(record())).json()).toMatchObject({ ok: false, error: 'voice_unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();
});

test('a recording becomes text; the limits stand before the paid call', async () => {
    fetchMock.mockResolvedValueOnce(heard('Стрижка завтра'));
    const ok = await POST(record());
    expect([ok.status, await ok.json()]).toEqual([200, expect.objectContaining({ text: 'Стрижка завтра' })]);
    expect(jest.mocked(consumeRateLimitBudgets).mock.calls[0][0][0].key).not.toContain('10.0.0.1');
    fetchMock.mockClear();
    expect((await POST(record('x', 'text/html'))).status).toBe(400);
    expect((await POST(record(new Uint8Array(SPEECH_LIMITS.maxBytes + 1)))).status).toBe(413);
    jest.mocked(checkRateLimit).mockResolvedValueOnce({ success: false, retryAfter: 9 } as never);
    expect((await POST(record())).status).toBe(429);
    jest.mocked(consumeRateLimitBudgets).mockResolvedValueOnce([{ success: true }, { success: false }] as never);
    expect((await POST(record())).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(heard(''));
    expect((await POST(record())).status).toBe(422);
});
