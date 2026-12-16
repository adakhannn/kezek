import { clientAssistantChannelsOf, settingsPatchSchema } from '@/lib/billing/billingAdminService';

/** Super-admin side of «Запись через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md): the platform switch and the channel split. */
describe('billing admin: «Запись через WhatsApp»', () => {
    test('the settings patch takes the platform switch as a boolean only', () => {
        expect(settingsPatchSchema.safeParse({ whatsapp_assistant_enabled: true }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ whatsapp_assistant_enabled: false }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ whatsapp_assistant_enabled: 'yes' }).success).toBe(false);
        expect(settingsPatchSchema.safeParse({ telegram_assistant_enabled: true }).success).toBe(true);
        expect(settingsPatchSchema.safeParse({ telegram_assistant_enabled: 1 }).success).toBe(false);
    });

    test('client chat messages by channel: counts only, anything else is no split', () => {
        expect(clientAssistantChannelsOf({ web: 12, whatsapp: 3 })).toEqual({ web: 12, whatsapp: 3, telegram: 0 });
        expect(clientAssistantChannelsOf({ web: 12, whatsapp: 3, telegram: 4 })).toEqual({ web: 12, whatsapp: 3, telegram: 4 });
        for (const bad of [null, [], { web: 1 }, { web: '1', whatsapp: 2 }, { web: 1.5, whatsapp: 0 }, { web: 1, whatsapp: 0, telegram: 'x' }]) expect(clientAssistantChannelsOf(bad)).toBeNull();
    });
});
