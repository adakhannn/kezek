jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { readWhatsAppSalonUrl, resetWhatsAppSwitchCache } from '@/lib/whatsappAssistant/settings';

/* The salon page button of «Запись через WhatsApp»: the platform switch is remembered for 30 s while it is off. */

const ENV = { ...process.env };
const READY = {
    WHATSAPP_ASSISTANT_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test-token-not-real', WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_ASSISTANT_NUMBER: '996555000111', WHATSAPP_APP_SECRET: 'test-secret-not-real', WHATSAPP_VERIFY_TOKEN: 'test-verify-not-real',
    WHATSAPP_ASSISTANT_HASH_SECRET: 'test-hash-secret-not-real-0123456789', ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real',
};
const BIZ = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
    process.env = { ...ENV, ...READY };
    resetWhatsAppSwitchCache();
});
afterAll(() => { process.env = ENV; });

const client = (status: Record<string, unknown>) => ({ rpc: jest.fn(async () => ({ data: status, error: null })) });

test('switch off: one status call, then no call for 30 s; switch on: the link with the code', async () => {
    let now = 1_000_000;
    const off = client({ global: false, enabled: true, available: false, code: 'abc234' });
    expect(await readWhatsAppSalonUrl(off as never, BIZ, 'Салон', 'ru', () => now)).toBeNull();
    expect(await readWhatsAppSalonUrl(off as never, BIZ, 'Салон', 'ru', () => now + 29_000)).toBeNull();
    expect(off.rpc).toHaveBeenCalledTimes(1);

    now += 31_000;
    const on = client({ global: true, enabled: true, available: true, code: 'abc234' });
    const url = await readWhatsAppSalonUrl(on as never, BIZ, 'Салон', 'ru', () => now);
    expect(url).toMatch(/^https:\/\/wa\.me\/996555000111\?text=.*k-abc234/);
    // While the switch is on every page asks: a salon turned off or out of messages hides the button at once.
    await readWhatsAppSalonUrl(on as never, BIZ, 'Салон', 'ru', () => now + 1);
    expect(on.rpc).toHaveBeenCalledTimes(2);
});

test('the deployment is not configured: no call at all', async () => {
    delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
    const any = client({ global: true, enabled: true, available: true, code: 'abc234' });
    expect(await readWhatsAppSalonUrl(any as never, BIZ, 'Салон', 'ru')).toBeNull();
    expect(any.rpc).not.toHaveBeenCalled();
});
