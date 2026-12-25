import type { ClientCard, ClientCardPackageSale, ClientKind, ClientsPage, ClientSort } from './clientCardTypes';

import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { BusinessAccessReadError, listManagedBusinessRoles } from '@/lib/businessManagerAccess';
import { logWarn } from '@/lib/log';
import { readSectionRows, sectionOff } from '@/lib/sections/businessSections';
import type { DbTableClient } from '@/lib/supabaseTypes';

/**
 * Client card, step 1: reads of public.business_clients_page and public.business_client_card
 * (20261228090000_business_client_card.sql). The RPCs run with the caller's own session (cookie or the app's
 * Bearer token), so the database checks the role itself (finance_can_manage_business) and scopes every row to
 * the business. Errors become 400/403/404 by the code the SQL raises; anything else is a 500 without database
 * text. The client key is never logged: it can hold a phone.
 */

const m = serverClientsRu;

type RpcError = { code?: string | null; message?: string | null } | null;
export type ClientCardRpc = {
    rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError }>;
};

export type ClientCardFailure = { ok: false; status: 400 | 403 | 404 | 500; error: 'validation' | 'forbidden' | 'not_found' | 'internal'; message: string };
export type ClientCardResult<T> = { ok: true; data: T } | ClientCardFailure;

/** The opener's role in the business, for the client_card_opened analytics event (staff: a master, step 2). */
export type ClientCardViewerRole = 'owner' | 'platform_admin' | 'staff';

function failure(scope: string, error: RpcError): ClientCardFailure {
    const text = `${error?.message ?? ''}`;
    if (text.includes('CLIENT_CARD_FORBIDDEN') || error?.code === '42501') {
        return { ok: false, status: 403, error: 'forbidden', message: m['server.clients.forbidden'] };
    }
    if (text.includes('CLIENT_CARD_NOT_FOUND')) {
        return { ok: false, status: 404, error: 'not_found', message: m['server.clients.notFound'] };
    }
    if (text.includes('CLIENT_CARD_BAD_')) {
        return { ok: false, status: 400, error: 'validation', message: m['server.clients.invalid'] };
    }
    reportDatabaseError(scope, error, m['server.clients.failed']);
    return { ok: false, status: 500, error: 'internal', message: m['server.clients.failed'] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export async function readClientsPage(
    db: ClientCardRpc,
    args: { bizId: string; search: string | null; sort: ClientSort; limit: number; offset: number },
): Promise<ClientCardResult<ClientsPage>> {
    const { data, error } = await db.rpc('business_clients_page', {
        p_biz_id: args.bizId,
        p_search: args.search,
        p_sort: args.sort,
        p_limit: args.limit,
        p_offset: args.offset,
    });
    if (error) return failure('BusinessClientsPage', error);
    if (!isRecord(data) || !Array.isArray(data.items)) return failure('BusinessClientsPage', { message: 'unexpected answer' });
    return { ok: true, data: { total: Number(data.total ?? 0), items: data.items as ClientsPage['items'] } };
}

export async function readClientCard(
    db: ClientCardRpc,
    args: { bizId: string; key: string; historyLimit: number; historyOffset: number; locale: 'ru' | 'ky' | 'en' },
): Promise<ClientCardResult<ClientCard>> {
    const { data, error } = await db.rpc('business_client_card', {
        p_biz_id: args.bizId,
        p_key: args.key,
        p_history_limit: args.historyLimit,
        p_history_offset: args.historyOffset,
        p_locale: args.locale,
    });
    if (error) return failure('BusinessClientCard', error);
    if (!isRecord(data) || !isRecord(data.client) || !Array.isArray(data.history)) {
        return failure('BusinessClientCard', { message: 'unexpected answer' });
    }
    return { ok: true, data: data as unknown as ClientCard };
}

/**
 * The caller's role in the business, for client_card_opened: the owner (or a co-owner), else the platform
 * admin (the RPC has already let the caller in). Null when the roles cannot be read: no event, the card still opens.
 */
export async function readViewerRole(admin: DbTableClient, userId: string, bizId: string): Promise<ClientCardViewerRole | null> {
    try {
        const roles = await listManagedBusinessRoles(admin, userId);
        return roles.get(bizId) ?? 'platform_admin';
    } catch (error) {
        // only the analytics event needs the role: an unreadable role never fails the card
        if (!(error instanceof BusinessAccessReadError)) {
            logWarn('BusinessClientCard', 'viewer role was not read', { error: error instanceof Error ? error.message : 'unknown' });
        }
        return null;
    }
}

/**
 * Whether «Продать пакет» belongs on the card: the owner keeps «Пакеты визитов» on and at least one package is on sale. The sale itself
 * checks everything again. Unread: no button, the card still opens.
 */
export async function readPackageSale(admin: DbTableClient, bizId: string, kind: ClientKind): Promise<ClientCardPackageSale | null> {
    try {
        const [rows, plans] = await Promise.all([
            readSectionRows(admin, bizId),
            admin.from('visit_package_plans').select('id').eq('biz_id', bizId).eq('is_active', true).limit(1),
        ]);
        if (plans.error) {
            logWarn('BusinessClientCard', 'packages on sale were not read', { code: plans.error.code ?? 'unknown' });
            return null;
        }
        if (sectionOff(rows, 'visit_packages') || !plans.data?.length) return null;
        return kind === 'guest' ? 'account_needed' : 'ready';
    } catch (error) {
        logWarn('BusinessClientCard', 'packages on sale were not read', { error: error instanceof Error ? error.message : 'unknown' });
        return null;
    }
}

type AnalyticsInsertClient = {
    from: (table: 'analytics_events') => { insert: (row: Record<string, unknown>) => PromiseLike<{ error: RpcError }> };
};

/**
 * client_card_opened, written by the server when a card's first page was read: the business and the opener's role
 * only (no client, no opener id, no key). A failed write is a warning and never fails the card.
 */
export async function recordClientCardOpened(
    admin: AnalyticsInsertClient,
    event: { bizId: string; role: ClientCardViewerRole; source: 'web' | 'mobile' },
): Promise<void> {
    try {
        const { error } = await admin.from('analytics_events').insert({
            event_type: 'client_card_opened',
            biz_id: event.bizId,
            source: event.source,
            client_id: null,
            metadata: { role: event.role },
        });
        if (error) logWarn('BusinessClientCard', 'client_card_opened was not recorded', { code: error.code ?? 'unknown' });
    } catch (error) {
        logWarn('BusinessClientCard', 'client_card_opened was not recorded', { error: error instanceof Error ? error.message : 'unknown' });
    }
}
