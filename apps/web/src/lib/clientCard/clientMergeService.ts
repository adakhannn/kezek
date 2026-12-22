import { normalizePhoneE164 } from '@shared-client/validation';

import type { ClientCardRpc } from './clientCardService';
import {
    CLIENT_LOOKUP_LIMIT,
    type ClientDeleteGuestDataResult,
    type ClientImportResult,
    type ClientImportRow,
    type ClientListItem,
    type ClientLookupItem,
    type ClientMergeResult,
    type ClientUnmergeResult,
} from './clientCardTypes';

import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';

/**
 * Client card, step 3 (20261228110000_business_client_merge.sql): manual merge and unmerge, a guest's data deletion,
 * and «Из базы» for the reception and the queue. The RPCs run with the caller's own session (owner is
 * checked by the database). A refusal keeps its SQL code for the screens (`code` and `details.code`); a merge refusal
 * also carries its reason (`details.reason`). Keys, phones and names are never logged: only the SQL state reaches
 * Sentry.
 */

const m = serverClientsRu;

type RpcError = { code?: string | null; message?: string | null; details?: string | null } | null;

export const CLIENT_MERGE_REASONS = ['same_card', 'account_pair', 'source_merged', 'source_has_children', 'target_merged', 'not_found'] as const;
export type ClientMergeReason = (typeof CLIENT_MERGE_REASONS)[number];

export type ClientMergeErrorCode =
    | 'CLIENT_MERGE_FORBIDDEN'
    | 'CLIENT_MERGE_INVALID'
    | 'CLIENT_DELETE_NOT_GUEST'
    | 'CLIENT_DELETE_HAS_UPCOMING'
    | 'CLIENT_DELETE_CONFIRM_MISMATCH'
    | 'CLIENT_CARD_FORBIDDEN'
    | 'CLIENT_CARD_NOT_FOUND'
    | 'CLIENT_CARD_BAD_KEY'
    | 'CLIENT_IMPORT_BAD_ROWS'
    | 'CLIENT_IMPORT_LIMIT';

export type ClientMergeFailure = {
    ok: false;
    status: 400 | 403 | 404 | 409 | 500;
    error: 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'internal';
    message: string;
    code: ClientMergeErrorCode | null;
    reason?: ClientMergeReason;
};
export type ClientMergeServiceResult<T> = { ok: true; data: T } | ClientMergeFailure;

// Ordered: the first code found in the database message wins.
const KNOWN: { code: ClientMergeErrorCode; status: ClientMergeFailure['status']; error: ClientMergeFailure['error']; message: string }[] = [
    { code: 'CLIENT_MERGE_FORBIDDEN', status: 403, error: 'forbidden', message: m['server.clients.mergeForbidden'] },
    { code: 'CLIENT_MERGE_INVALID', status: 409, error: 'conflict', message: m['server.clients.mergeInvalid'] },
    { code: 'CLIENT_DELETE_NOT_GUEST', status: 409, error: 'conflict', message: m['server.clients.deleteNotGuest'] },
    { code: 'CLIENT_DELETE_HAS_UPCOMING', status: 409, error: 'conflict', message: m['server.clients.deleteHasUpcoming'] },
    { code: 'CLIENT_DELETE_CONFIRM_MISMATCH', status: 400, error: 'validation', message: m['server.clients.deleteConfirmMismatch'] },
    { code: 'CLIENT_CARD_FORBIDDEN', status: 403, error: 'forbidden', message: m['server.clients.forbidden'] },
    { code: 'CLIENT_CARD_NOT_FOUND', status: 404, error: 'not_found', message: m['server.clients.notFound'] },
    { code: 'CLIENT_CARD_BAD_KEY', status: 400, error: 'validation', message: m['server.clients.invalid'] },
    { code: 'CLIENT_IMPORT_BAD_ROWS', status: 400, error: 'validation', message: m['server.clients.importInvalid'] },
    { code: 'CLIENT_IMPORT_LIMIT', status: 409, error: 'conflict', message: m['server.clients.importLimit'] },
];

export function mergeFailure(scope: string, error: RpcError, fallback: string): ClientMergeFailure {
    const text = `${error?.message ?? ''}`;
    const known = KNOWN.find((entry) => text.includes(entry.code));
    if (known) {
        const failure: ClientMergeFailure = { ok: false, status: known.status, error: known.error, message: known.message, code: known.code };
        if (known.code === 'CLIENT_MERGE_INVALID') {
            const detail = `${error?.details ?? ''}`.trim();
            failure.reason = (CLIENT_MERGE_REASONS as readonly string[]).includes(detail) ? detail as ClientMergeReason : 'not_found';
        }
        return failure;
    }
    if (error?.code === '42501') {
        return { ok: false, status: 403, error: 'forbidden', message: m['server.clients.forbidden'], code: 'CLIENT_CARD_FORBIDDEN' };
    }
    reportDatabaseError(scope, { code: error?.code ?? 'unknown', message: 'client merge rpc failed' }, fallback);
    return { ok: false, status: 500, error: 'internal', message: fallback, code: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value ?? 0) || 0);

export async function mergeClientCards(
    db: ClientCardRpc,
    args: { bizId: string; sourceKey: string; targetKey: string },
): Promise<ClientMergeServiceResult<ClientMergeResult>> {
    const { data, error } = await db.rpc('business_client_merge', {
        p_biz_id: args.bizId,
        p_source_key: args.sourceKey,
        p_target_key: args.targetKey,
    });
    if (error) return mergeFailure('BusinessClientMerge', error, m['server.clients.mergeFailed']);
    if (!isRecord(data) || typeof data.rootKey !== 'string') {
        return mergeFailure('BusinessClientMerge', { message: 'unexpected answer' }, m['server.clients.mergeFailed']);
    }
    return { ok: true, data: { rootKey: data.rootKey } };
}

export async function unmergeClientCard(
    db: ClientCardRpc,
    args: { bizId: string; key: string },
): Promise<ClientMergeServiceResult<ClientUnmergeResult>> {
    const { data, error } = await db.rpc('business_client_unmerge', { p_biz_id: args.bizId, p_key: args.key });
    if (error) return mergeFailure('BusinessClientUnmerge', error, m['server.clients.unmergeFailed']);
    if (!isRecord(data) || data.ok !== true) {
        return mergeFailure('BusinessClientUnmerge', { message: 'unexpected answer' }, m['server.clients.unmergeFailed']);
    }
    return { ok: true, data: { rootKey: typeof data.rootKey === 'string' ? data.rootKey : null } };
}

export async function deleteGuestData(
    db: ClientCardRpc,
    args: { bizId: string; key: string; confirmLast4: string },
): Promise<ClientMergeServiceResult<ClientDeleteGuestDataResult>> {
    const { data, error } = await db.rpc('business_client_delete_guest_data', {
        p_biz_id: args.bizId,
        p_key: args.key,
        p_confirm_last4: args.confirmLast4,
    });
    if (error) return mergeFailure('BusinessClientDeleteGuestData', error, m['server.clients.deleteFailed']);
    if (!isRecord(data)) {
        return mergeFailure('BusinessClientDeleteGuestData', { message: 'unexpected answer' }, m['server.clients.deleteFailed']);
    }
    return { ok: true, data: { bookings: count(data.bookings), reviews: count(data.reviews), queue: count(data.queue), notes: count(data.notes) } };
}

// ---------------------------------------------------------------------------------------------------------------
// «Из базы»: the business's clients (business_clients_page with the caller's session: managers only), plus the one
// platform account whose confirmed phone or e-mail is exactly the search text (find_accounts_by_contact, service
// role, only after the page answered, i.e. for a manager of this business). Team members are never offered.
// ---------------------------------------------------------------------------------------------------------------

// The business's team (private.is_business_team_member): never offered as a client.
const TEAM_ROLE_KEYS = new Set(['owner', 'staff']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[\d\s().-]+$/;

/** Digits of a complete phone as auth.users stores them (996555123456); 0555 123 456 and 555 123 456 are Kyrgyz. */
export function lookupPhoneDigits(query: string): string | null {
    if (!PHONE_RE.test(query)) return null;
    const digits = normalizePhoneE164(query)?.slice(1) ?? '';
    return digits.length >= 9 ? digits : null;
}

type AccountRow = { id?: unknown; full_name?: unknown };
type Query = PromiseLike<{ data: unknown; error: RpcError }>;
export type ClientLookupAdmin = {
    rpc: (fn: string, args: Record<string, unknown>) => Query;
    from: (table: string) => {
        select: (columns: string) => {
            eq: (column: string, value: string) => Query & {
                in: (column: string, values: string[]) => Query;
                eq: (column: string, value: string) => Query & { limit: (n: number) => Query };
            };
            in: (column: string, values: string[]) => Query;
        };
    };
};

function listItemToLookup(item: ClientListItem): ClientLookupItem {
    return {
        key: item.key,
        kind: item.kind,
        name: item.name,
        phone: item.phone,
        email: item.email,
        visits: count(item.visits),
        lastVisitAt: item.lastVisitAt ?? null,
        accountId: item.key.startsWith('a:') ? item.key.slice(2) : null,
        isClient: true,
    };
}

export async function lookupBusinessClients(
    db: ClientCardRpc,
    admin: ClientLookupAdmin,
    args: { bizId: string; q: string },
): Promise<ClientMergeServiceResult<ClientLookupItem[]>> {
    const q = args.q.trim().slice(0, 100);
    if (q.length < 2) return { ok: true, data: [] };

    const { data, error } = await db.rpc('business_clients_page', {
        p_biz_id: args.bizId,
        p_search: q,
        p_sort: 'lastVisit',
        p_limit: CLIENT_LOOKUP_LIMIT,
        p_offset: 0,
    });
    if (error) return mergeFailure('BusinessClientLookup', error, m['server.clients.lookupFailed']);
    if (!isRecord(data) || !Array.isArray(data.items)) {
        return mergeFailure('BusinessClientLookup', { message: 'unexpected answer' }, m['server.clients.lookupFailed']);
    }
    const items = (data.items as ClientListItem[]).map(listItemToLookup);

    const email = EMAIL_RE.test(q) ? q.toLowerCase() : null;
    const digits = email ? null : lookupPhoneDigits(q);
    if (!email && !digits) return { ok: true, data: items };

    const found = await admin.rpc('find_accounts_by_contact', email ? { p_email: email } : { p_phone_digits: digits });
    if (found.error) return mergeFailure('BusinessClientLookup', found.error, m['server.clients.lookupFailed']);
    const listed = new Set(items.map((item) => item.accountId).filter(Boolean));
    const accounts = ((Array.isArray(found.data) ? found.data : []) as AccountRow[])
        .filter((row): row is { id: string; full_name?: unknown } => typeof row.id === 'string' && !listed.has(row.id));
    if (accounts.length === 0) return { ok: true, data: items };

    const ids = accounts.map((row) => row.id);
    const [staff, business, profiles, roles] = await Promise.all([
        admin.from('staff').select('user_id').eq('biz_id', args.bizId).in('user_id', ids),
        admin.from('businesses').select('owner_id').eq('id', args.bizId),
        admin.from('profiles').select('id,full_name').in('id', ids),
        admin.from('user_roles').select('user_id,roles(key)').eq('biz_id', args.bizId).in('user_id', ids),
    ]);
    if (staff.error || business.error || profiles.error || roles.error) {
        return mergeFailure('BusinessClientLookup', staff.error ?? business.error ?? profiles.error ?? roles.error, m['server.clients.lookupFailed']);
    }
    const teamRole = (row: { roles?: unknown }) => {
        const list = Array.isArray(row.roles) ? row.roles : [row.roles];
        return list.some((role) => typeof role === 'object' && role !== null && TEAM_ROLE_KEYS.has(String((role as { key?: unknown }).key)));
    };
    const team = new Set<string>([
        ...((staff.data ?? []) as { user_id?: unknown }[]).map((row) => row.user_id),
        ...((roles.data ?? []) as { user_id?: unknown; roles?: unknown }[]).filter(teamRole).map((row) => row.user_id),
        ...((business.data ?? []) as { owner_id?: unknown }[]).map((row) => row.owner_id),
    ].filter((id): id is string => typeof id === 'string'));
    const names = new Map(((profiles.data ?? []) as { id?: unknown; full_name?: unknown }[])
        .filter((row): row is { id: string; full_name?: unknown } => typeof row.id === 'string')
        .map((row) => [row.id, typeof row.full_name === 'string' ? row.full_name.trim() : '']));

    const extras: ClientLookupItem[] = [];
    for (const account of accounts) {
        if (team.has(account.id)) continue;
        // A client of the business not on this page (e.g. only package-bought or past the page) still opens its card.
        const booked = await admin.from('bookings').select('id').eq('biz_id', args.bizId).eq('client_id', account.id).limit(1);
        if (booked.error) return mergeFailure('BusinessClientLookup', booked.error, m['server.clients.lookupFailed']);
        const isClient = Array.isArray(booked.data) && booked.data.length > 0;
        extras.push({
            key: isClient ? `a:${account.id}` : null,
            kind: 'account',
            name: names.get(account.id) || (typeof account.full_name === 'string' ? account.full_name.trim() : '') || null,
            // only the contact that was typed: it is the confirmed one the walk-in queue checks (20261214090000)
            phone: digits ? `+${digits}` : null,
            email: email,
            visits: 0,
            lastVisitAt: null,
            accountId: account.id,
            isClient,
        });
    }
    return { ok: true, data: [...extras, ...items] };
}

/** The owner's client list from a file (20261231580000): `apply` false only counts. */
export async function importBusinessClients(
    db: ClientCardRpc,
    args: { bizId: string; rows: ClientImportRow[]; apply: boolean },
): Promise<ClientMergeServiceResult<ClientImportResult>> {
    const { data, error } = await db.rpc('business_clients_import', { p_biz_id: args.bizId, p_rows: args.rows, p_apply: args.apply });
    if (error) return mergeFailure('BusinessClientsImport', error, m['server.clients.importFailed']);
    if (!isRecord(data)) return mergeFailure('BusinessClientsImport', { message: 'unexpected answer' }, m['server.clients.importFailed']);
    return {
        ok: true,
        data: {
            total: count(data.total), added: count(data.added), existing: count(data.existing),
            duplicates: count(data.duplicates), invalid: count(data.invalid), team: count(data.team),
        },
    };
}
