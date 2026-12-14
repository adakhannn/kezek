import { whatsAppAssistantDeployment, whatsAppAssistantNumber } from './config';
import { whatsAppAssistantText } from './messages';
import { whatsAppSalonLink } from './text';

import { logError } from '@/lib/log';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The salon side of «Запись через WhatsApp» for the settings card (owner) and the salon page button (clients).
 *
 *   connected: the deployment is configured (env) and the platform switch is on (super-admin, after the Meta webhook is
 *              subscribed and tested). Off = the owner sees «WhatsApp ещё не подключён», clients see no button;
 *   enabled:   the salon's own toggle; in_plan: the tariff has the client chat (quota and cost cap above 0);
 *   available: connected, enabled, approved and messages left: the button is shown.
 */
export type WhatsAppSettings = {
    connected: boolean;
    enabled: boolean;
    in_plan: boolean;
    available: boolean;
    /** The salon's wa.me link (only when connected and the salon has a code). */
    url: string | null;
};

const row = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const CODE = /^[a-z2-9]{6}$/;

/** The prefilled first message: «Запись в «{salon}» #k-<code>» in the page language. */
export function salonWhatsAppUrl(code: string | null, salonName: string, locale: ReportsLocale): string | null {
    const number = whatsAppAssistantNumber();
    if (!number || !code || !CODE.test(code)) return null;
    const name = salonName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
    return whatsAppSalonLink(number, whatsAppAssistantText(locale, 'server.whatsAppAssistant.prefill', { salon: name, code }));
}

/**
 * The platform switch as the last status answer saw it, per server instance. While it is known to be off (for 30 s),
 * salon pages skip the status RPC: with the deployment configured but the switch off, a page view costs no extra call.
 * A switch turned on shows the buttons within 30 s; turned off, hides them at once on the next status answer.
 */
const SWITCH_CACHE_MS = 30_000;
let platformSwitch: { on: boolean; at: number } | null = null;

/** Tests only. */
export function resetWhatsAppSwitchCache(): void {
    platformSwitch = null;
}

/** The salon page's button: the link, or null (deployment off, switch off, salon off, nothing left). Never throws. */
export async function readWhatsAppSalonUrl(admin: DbRpcClient, bizId: string, salonName: string, locale: ReportsLocale, now: () => number = Date.now): Promise<string | null> {
    if (!whatsAppAssistantDeployment().ready) return null;
    if (platformSwitch && !platformSwitch.on && now() - platformSwitch.at < SWITCH_CACHE_MS) return null;
    try {
        const { data, error } = await admin.rpc('whatsapp_assistant_status', { p_biz: bizId });
        if (error) {
            logError('WhatsAppAssistant', 'whatsapp_assistant_status failed', { code: error.code ?? null });
            return null;
        }
        const status = row(data);
        platformSwitch = { on: status.global === true, at: now() };
        return status.available === true ? salonWhatsAppUrl(typeof status.code === 'string' ? status.code : null, salonName, locale) : null;
    } catch {
        return null;
    }
}

function settingsOf(data: unknown, salonName: string, locale: ReportsLocale): WhatsAppSettings {
    const r = row(data);
    const connected = whatsAppAssistantDeployment().ready && r.global === true;
    return {
        connected,
        enabled: r.enabled === true,
        in_plan: r.in_plan === true,
        available: connected && r.available === true,
        url: connected && r.enabled === true ? salonWhatsAppUrl(typeof r.code === 'string' ? r.code : null, salonName, locale) : null,
    };
}

export type WhatsAppSettingsResult = { ok: true; data: WhatsAppSettings } | { ok: false; reason: 'forbidden' | 'not_in_plan' | 'not_connected' | 'unavailable' };

export async function readWhatsAppSettings(admin: DbRpcClient, bizId: string, actorId: string, salonName: string, locale: ReportsLocale): Promise<WhatsAppSettingsResult> {
    try {
        const { data, error } = await admin.rpc('whatsapp_assistant_settings', { p_biz: bizId, p_actor: actorId });
        if (error) return { ok: false, reason: (error.message ?? '').includes('FORBIDDEN') ? 'forbidden' : 'unavailable' };
        return { ok: true, data: settingsOf(data, salonName, locale) };
    } catch {
        return { ok: false, reason: 'unavailable' };
    }
}

/** Turning on needs the connection and the tariff; turning off always works. */
export async function setWhatsAppEnabled(admin: DbRpcClient, bizId: string, actorId: string, enabled: boolean, salonName: string, locale: ReportsLocale): Promise<WhatsAppSettingsResult> {
    if (enabled) {
        const current = await readWhatsAppSettings(admin, bizId, actorId, salonName, locale);
        if (!current.ok) return current;
        if (!current.data.connected) return { ok: false, reason: 'not_connected' };
    }
    try {
        const { data, error } = await admin.rpc('whatsapp_assistant_set_enabled', { p_biz: bizId, p_actor: actorId, p_enabled: enabled });
        if (error) {
            const message = error.message ?? '';
            if (message.includes('FORBIDDEN')) return { ok: false, reason: 'forbidden' };
            if (message.includes('WHATSAPP_ASSISTANT_NOT_IN_PLAN')) return { ok: false, reason: 'not_in_plan' };
            logError('WhatsAppAssistant', 'whatsapp_assistant_set_enabled failed', { code: error.code ?? null });
            return { ok: false, reason: 'unavailable' };
        }
        return { ok: true, data: settingsOf(data, salonName, locale) };
    } catch {
        return { ok: false, reason: 'unavailable' };
    }
}
