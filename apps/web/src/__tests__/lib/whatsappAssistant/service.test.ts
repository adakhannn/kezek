jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => ({})) }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(() => ({})), createSupabaseAdminClient: jest.fn(() => ({})) }));
jest.mock('@/lib/whatsappAssistant/config', () => ({ ...jest.requireActual('@/lib/whatsappAssistant/config'), whatsAppAssistantReady: jest.fn(() => true) }));
jest.mock('@/lib/whatsappAssistant/worker', () => ({ runWhatsAppAssistantWorker: jest.fn() }));

import { logError } from '@/lib/log';
import { runWhatsAppAssistantOnce } from '@/lib/whatsappAssistant/service';
import { WhatsAppAssistantStoreError } from '@/lib/whatsappAssistant/store';
import { runWhatsAppAssistantWorker } from '@/lib/whatsappAssistant/worker';

/* «Запись через WhatsApp»: a database without the migration is «nothing to run» for the cron, not a failure. */

test('missing schema: null (the cron answers enabled:false, 200), logged once; other errors still throw', async () => {
    jest.mocked(runWhatsAppAssistantWorker).mockRejectedValue(new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_SCHEMA_MISSING'));
    expect(await runWhatsAppAssistantOnce()).toBeNull();
    expect(await runWhatsAppAssistantOnce()).toBeNull();
    expect(jest.mocked(logError).mock.calls.filter(([scope]) => scope === 'WhatsAppAssistant')).toHaveLength(1);

    jest.mocked(runWhatsAppAssistantWorker).mockRejectedValue(new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_DATABASE_FAILED'));
    await expect(runWhatsAppAssistantOnce()).rejects.toMatchObject({ code: 'WHATSAPP_ASSISTANT_DATABASE_FAILED' });

    const result = { claimed: 0, replied: 0, ignored: 0, deferred: 0, failed: 0, errors: 0 };
    jest.mocked(runWhatsAppAssistantWorker).mockResolvedValue(result);
    expect(await runWhatsAppAssistantOnce()).toEqual(result);
});
