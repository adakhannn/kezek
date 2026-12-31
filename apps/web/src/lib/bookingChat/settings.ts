import { logError } from '@/lib/log';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The business side of a booking chat in a messenger, for the settings card (owner) and the business page button (clients).
 *
 *   connected: the deployment is configured (env) and the platform switch is on (super-admin). Off = the owner sees «ещё не
 *              подключён», clients see no button;
 *   enabled:   the business's own toggle; in_plan: the tariff has the client chat (quota and cost cap above 0);
 *   available: connected, enabled, approved and messages left: the button is shown.
 */
export type ChatSettings = {
    connected: boolean;
    enabled: boolean;
    in_plan: boolean;
    available: boolean;
    /** The business's link to the messenger (only when connected and the business has a code). */
    url: string | null;
};
/** The link to the messenger by the language of the page it stands on. */
export type ChatLinks = Record<ReportsLocale, string>;
export type ChatSettingsResult = { ok: true; data: ChatSettings } | { ok: false; reason: 'forbidden' | 'not_in_plan' | 'not_connected' | 'unavailable' };

const row = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const CODE = /^[a-z2-9]{6}$/;
const SWITCH_CACHE_MS = 30_000;

type Config = {
    logScope: string;
    /** Added to every call: nothing for WhatsApp (the database default), {p_channel} for the others. */
    scope: { p_channel?: 'telegram' };
    ready: () => boolean;
    url: (code: string, salonName: string, locale: ReportsLocale) => string | null;
};

export function createChatSettings({ logScope, scope, ready, url }: Config) {
    /**
     * The platform switch as the last status answer saw it, per server instance. While it is known to be off (for 30 s),
     * business pages skip the status RPC: with the deployment configured but the switch off, a page view costs no extra
     * call. A switch turned on shows the buttons within 30 s; turned off, hides them at once on the next status answer.
     */
    let platformSwitch: { on: boolean; at: number } | null = null;
    const urlOf = (code: unknown, salonName: string, locale: ReportsLocale) =>
        (typeof code === 'string' && CODE.test(code) ? url(code, salonName, locale) : null);
    const settingsOf = (data: unknown, salonName: string, locale: ReportsLocale): ChatSettings => {
        const r = row(data);
        const connected = ready() && r.global === true;
        return {
            connected,
            enabled: r.enabled === true,
            in_plan: r.in_plan === true,
            available: connected && r.available === true,
            url: connected && r.enabled === true ? urlOf(r.code, salonName, locale) : null,
        };
    };
    const read = async (admin: DbRpcClient, bizId: string, actorId: string, salonName: string, locale: ReportsLocale): Promise<ChatSettingsResult> => {
        try {
            const { data, error } = await admin.rpc('whatsapp_assistant_settings', { p_biz: bizId, p_actor: actorId, ...scope });
            if (error) return { ok: false, reason: (error.message ?? '').includes('FORBIDDEN') ? 'forbidden' : 'unavailable' };
            return { ok: true, data: settingsOf(data, salonName, locale) };
        } catch {
            return { ok: false, reason: 'unavailable' };
        }
    };

    /** The code of the business while its page shows the button; null otherwise (deployment off, switch off, business off, nothing left). Never throws. */
    const readCode = async (admin: DbRpcClient, bizId: string, now: () => number): Promise<unknown> => {
        if (!ready()) return null;
        if (platformSwitch && !platformSwitch.on && now() - platformSwitch.at < SWITCH_CACHE_MS) return null;
        try {
            const { data, error } = await admin.rpc('whatsapp_assistant_status', { p_biz: bizId, ...scope });
            if (error) {
                logError(logScope, 'whatsapp_assistant_status failed', { code: error.code ?? null });
                return null;
            }
            const status = row(data);
            platformSwitch = { on: status.global === true, at: now() };
            return status.available === true ? status.code : null;
        } catch {
            return null;
        }
    };

    return {
        /** Tests only. */
        resetCache: () => { platformSwitch = null; },
        /** The business page's button: the link, or null when there is none. Never throws. */
        readUrl: async (admin: DbRpcClient, bizId: string, salonName: string, locale: ReportsLocale, now: () => number = Date.now): Promise<string | null> =>
            urlOf(await readCode(admin, bizId, now), salonName, locale),
        /** The same link in every language, for an answer that serves all visitors: the first message is written in the language of the page. */
        readUrls: async (admin: DbRpcClient, bizId: string, salonName: string): Promise<ChatLinks | null> => {
            const code = await readCode(admin, bizId, Date.now);
            const [ru, ky, en] = (['ru', 'ky', 'en'] as const).map((locale) => urlOf(code, salonName, locale));
            return ru && ky && en ? { ru, ky, en } : null;
        },
        read,
        /** Turning on needs the connection and the tariff; turning off always works. */
        setEnabled: async (admin: DbRpcClient, bizId: string, actorId: string, enabled: boolean, salonName: string, locale: ReportsLocale): Promise<ChatSettingsResult> => {
            if (enabled) {
                const current = await read(admin, bizId, actorId, salonName, locale);
                if (!current.ok) return current;
                if (!current.data.connected) return { ok: false, reason: 'not_connected' };
            }
            try {
                const { data, error } = await admin.rpc('whatsapp_assistant_set_enabled', { p_biz: bizId, p_actor: actorId, p_enabled: enabled, ...scope });
                if (error) {
                    const message = error.message ?? '';
                    if (message.includes('FORBIDDEN')) return { ok: false, reason: 'forbidden' };
                    if (message.includes('WHATSAPP_ASSISTANT_NOT_IN_PLAN')) return { ok: false, reason: 'not_in_plan' };
                    logError(logScope, 'whatsapp_assistant_set_enabled failed', { code: error.code ?? null });
                    return { ok: false, reason: 'unavailable' };
                }
                return { ok: true, data: settingsOf(data, salonName, locale) };
            } catch {
                return { ok: false, reason: 'unavailable' };
            }
        },
    };
}
