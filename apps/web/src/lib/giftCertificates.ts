/**
 * Gift certificates on a sum (docs/GIFT_CERTIFICATES.md). Every sum, right and term is decided by the SQL commands of 20261231930000;
 * these are their only callers. An error of theirs becomes a fixed message, the database text stays in the log.
 */
import type {
    GiftCertificate, GiftCertificateCard, GiftCertificateFinance, GiftCertificateList, GiftCertificatePage, LineCertificate,
} from '@shared-client/giftCertificates';

import { serverCertificatesRu as M } from '@/app/_components/i18n/dictionaries/serverCertificates.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { logError } from '@/lib/log';
import { certificateSaleOffFailure } from '@/lib/sections/sectionOff';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';

export type CertificateFailure = { ok: false; status: number; error: string; message: string; details?: { code: string } | { section: string } };
export type CertificateResult<T> = { ok: true; data: T } | CertificateFailure;
type RpcAnswer = { data: unknown; error: { code?: string; message?: string; details?: string | null } | null };

const fail = (status: number, error: string, message: string, code?: string): CertificateFailure =>
    ({ ok: false, status, error, message, ...(code ? { details: { code } } : {}) });
const conflict = (code: string, message: string) => fail(409, 'conflict', message, code);

const FAILURES: Readonly<Record<string, CertificateFailure>> = {
    CERTIFICATE_NOT_FOUND: fail(404, 'not_found', M['server.certificates.notFound']),
    CERTIFICATE_SALE_INVALID: fail(400, 'validation', M['server.certificates.saleInvalid']),
    CERTIFICATE_BRANCH_REQUIRED: fail(400, 'validation', M['server.certificates.branchRequired']),
    CERTIFICATE_BRANCH_INVALID: fail(400, 'validation', M['server.certificates.branchInvalid']),
    CERTIFICATE_DATE_INVALID: fail(400, 'validation', M['server.certificates.dateInvalid']),
    CERTIFICATE_REASON_REQUIRED: fail(400, 'validation', M['server.certificates.reasonRequired']),
    CERTIFICATE_REQUEST_REUSED: conflict('CERTIFICATE_REQUEST_REUSED', M['server.certificates.requestReused']),
    CERTIFICATE_IN_OPEN_SHIFT: conflict('CERTIFICATE_IN_OPEN_SHIFT', M['server.certificates.inOpenShift']),
    CERTIFICATE_STALE: conflict('CERTIFICATE_STALE', M['server.certificates.stale']),
    CERTIFICATE_CANCELLED: conflict('CERTIFICATE_CANCELLED', M['server.certificates.cancelled']),
    CERTIFICATE_EXPIRED: conflict('CERTIFICATE_EXPIRED', M['server.certificates.expired']),
    CERTIFICATE_SOLD_LATER: conflict('CERTIFICATE_SOLD_LATER', M['server.certificates.soldLater']),
    CERTIFICATE_EMPTY: conflict('CERTIFICATE_EMPTY', M['server.certificates.empty']),
    SHIFT_STALE: conflict('SHIFT_STALE', M['server.certificates.shiftChanged']),
    SHIFT_CLOSED: conflict('SHIFT_CLOSED', M['server.certificates.shiftClosed']),
    REPORT_SCOPE_OR_RANGE_INVALID: fail(400, 'validation', serverStaffRu['server.staff.reportPeriodInvalid']),
};

/** A refusal written for people, or null for anything else. */
export function certificateFailure(error: { code?: string; message?: string; details?: string | null }): CertificateFailure | null {
    return FAILURES[error.message ?? ''] ?? certificateSaleOffFailure(error);
}

async function call<T>(client: DbRpcClient, name: string, args: Record<string, unknown>, forbidden: string, valid: (data: unknown) => boolean): Promise<CertificateResult<T>> {
    const { data, error } = await (client as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcAnswer> }).rpc(name, args);
    if (error) {
        const known = certificateFailure(error);
        if (known) return known;
        if (error.code === '42501') return fail(403, 'forbidden', forbidden);
        // Another command holds the certificate or the shift: nothing was written.
        if (error.code === '55P03' || error.code === '57014' || error.code === '40P01') return fail(503, 'service_unavailable', M['server.certificates.busy']);
        logError('GiftCertificates', `${name} failed`, error);
        return fail(500, 'internal', M['server.certificates.failed']);
    }
    if (!valid(data)) {
        logError('GiftCertificates', `${name} returned an unexpected shape`, { type: typeof data });
        return fail(500, 'internal', M['server.certificates.failed']);
    }
    return { ok: true, data: data as T };
}

const has = (...keys: string[]) => (data: unknown) => !!data && typeof data === 'object' && keys.every((key) => key in data);
const isCertificate = has('id', 'code', 'left', 'state');
type Owner = { bizId: string; actorId: string };
const owner = <T>(client: DbRpcClient, name: string, { bizId, actorId }: Owner, args: Record<string, unknown>, valid: (data: unknown) => boolean) =>
    call<T>(client, name, { p_biz_id: bizId, p_actor_id: actorId, ...args }, M['server.certificates.forbidden'], valid);

export const sellCertificate = (client: DbRpcClient, scope: Owner, sale: {
    amount: number; paymentMethod: string; branchId?: string | null; recipientName?: string | null; giverName?: string | null; requestId: string;
}) => owner<{ replayed: boolean; certificate: GiftCertificate }>(client, 'sell_gift_certificate', scope, {
    p_amount: sale.amount, p_payment_method: sale.paymentMethod, p_branch_id: nullableArg(sale.branchId),
    p_recipient_name: nullableArg(sale.recipientName), p_giver_name: nullableArg(sale.giverName), p_request_id: sale.requestId,
}, (data) => has('certificate')(data) && isCertificate((data as { certificate: unknown }).certificate));

export const listCertificates = (client: DbRpcClient, scope: Owner, query: { finished?: boolean; search?: string; before?: string; beforeId?: string; limit?: number }) =>
    owner<GiftCertificateList>(client, 'list_gift_certificates', scope, {
        p_finished: query.finished ?? false, p_search: nullableArg(query.search), p_before: nullableArg(query.before), p_before_id: nullableArg(query.beforeId), p_limit: query.limit ?? 50,
    }, has('items', 'owed', 'active', 'finished'));

export const readCertificate = (client: DbRpcClient, scope: Owner, id: string) =>
    owner<GiftCertificateCard>(client, 'read_gift_certificate', scope, { p_certificate_id: id }, (data) => isCertificate(data) && has('uses', 'events')(data));

export const extendCertificate = (client: DbRpcClient, scope: Owner, id: string, input: { version: number; validUntil: string }) =>
    owner<GiftCertificate>(client, 'extend_gift_certificate', scope, { p_certificate_id: id, p_version: input.version, p_valid_until: input.validUntil }, isCertificate);

export const reissueCertificate = (client: DbRpcClient, scope: Owner, id: string, input: { version: number }) =>
    owner<GiftCertificate>(client, 'reissue_gift_certificate', scope, { p_certificate_id: id, p_version: input.version }, isCertificate);

export const cancelCertificate = (client: DbRpcClient, scope: Owner, id: string, input: { version: number; reason: string; expectedRefund: number }) =>
    owner<GiftCertificate>(client, 'cancel_gift_certificate', scope, {
        p_certificate_id: id, p_version: input.version, p_reason: input.reason, p_expected_refund: input.expectedRefund,
    }, isCertificate);

export const readCertificateFinance = (client: DbRpcClient, scope: Owner, period: { dateFrom: string; dateTo: string; branchId?: string | null }) =>
    owner<GiftCertificateFinance>(client, 'read_gift_certificate_finance', scope, {
        p_date_from: period.dateFrom, p_date_to: period.dateTo, p_branch_id: nullableArg(period.branchId),
    }, has('sales', 'refunds', 'used', 'advanceRemaining'));

/** Puts a certificate on a saved line of an open shift, or takes it off (`code: null`). The sum is counted by the database. */
export const setLineCertificate = (client: DbRpcClient, scope: Owner & { staffId: string }, input: { itemId: string; code: string | null; expectedRevision: number }) =>
    call<LineCertificate>(client, 'set_shift_line_certificate', {
        p_biz_id: scope.bizId, p_staff_id: scope.staffId, p_actor_id: scope.actorId, p_item_id: input.itemId, p_code: input.code, p_expected_revision: input.expectedRevision,
    }, M['server.certificates.noShiftAccess'], has('itemId', 'certificateAmount', 'revision'));

/** What whoever has the code sees; null for a code that is not one. Throws when the database does not answer. */
export async function readCertificatePage(client: DbRpcClient, code: string, viewerId: string | null): Promise<GiftCertificatePage | null> {
    const { data, error } = await client.rpc('read_gift_certificate_page', { p_code: code, p_actor_id: nullableArg(viewerId) });
    if (error) throw error;
    return has('bizId', 'left', 'state')(data) ? (data as unknown as GiftCertificatePage) : null;
}
