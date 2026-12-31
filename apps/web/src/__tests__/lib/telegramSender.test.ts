/* sendTelegram: a Telegram that does not answer must not hold up whoever sends (the daily checks, a payment, a role application). */
const realFetch = global.fetch;
const realToken = process.env.TELEGRAM_BOT_TOKEN;
afterAll(() => {
    global.fetch = realFetch;
    if (realToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = realToken;
});

test('the request has a deadline of eight seconds', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '42:unit-test';
    const signal = new AbortController().signal;
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(signal);
    const fetchMock = jest.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ ok: true }) }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const { sendTelegram } = await import('@/lib/senders/telegram');
    await sendTelegram({ chatId: 7, text: 'Synthetic' });
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(fetchMock.mock.calls[0][1].signal).toBe(signal);
});
