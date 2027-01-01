import * as Crypto from 'expo-crypto';
import type { QueryClient } from '@tanstack/react-query';
import { certificateUrl, type CertificatePayment, type CertificateState, type GiftCertificate, type GiftCertificateCard, type GiftCertificateFinance, type GiftCertificateList } from '@shared-client/giftCertificates';

import type { Tone } from '../../../constants/theme';
import type { MobileI18nKey, Translate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getMobileApiUrl } from '../../../lib/apiUrl';
import { businessCommand } from '../assistant/assistantApi';

/*
 * Gift certificates on a sum (docs/GIFT_CERTIFICATES.md), the website's /dashboard/gift-certificates:
 *   GET  /api/dashboard/gift-certificates?finished&search&before&beforeId   the list and what the business owes
 *   POST /api/dashboard/gift-certificates                                   the sale, one Idempotency-Key each
 *   GET  /api/dashboard/gift-certificates/[id]                              one with its uses and history
 *   POST /api/dashboard/gift-certificates/[id]/extend | reissue | cancel    guarded by `version`
 *   GET  /api/dashboard/finance/certificates?dateFrom&dateTo&branchId       the report
 * Every sum is counted by the database.
 */

type Envelope<T> = { ok?: boolean; data?: T; message?: string };
const ROOT = '/api/dashboard/gift-certificates';

function dataOf<T>(response: Envelope<T> | null | undefined): T {
    if (!response?.ok || !response.data) throw new Error(response?.message || 'Certificates answer without data');
    return response.data;
}

export const certificateKeys = {
    all: (bizId: string) => ['manage', bizId, 'certificates'] as const,
    list: (bizId: string, finished: boolean, search: string) => ['manage', bizId, 'certificates', 'list', finished, search] as const,
    card: (bizId: string, id: string) => ['manage', bizId, 'certificates', 'card', id] as const,
    finance: (bizId: string, from: string, to: string, branchId: string) => ['manage', bizId, 'certificates', 'finance', from, to, branchId] as const,
};

/** After a sale, a refund or a use: the lists here, and the cash of the day that counts them. */
export function invalidateCertificates(queryClient: QueryClient, bizId: string): void {
    void queryClient.invalidateQueries({ queryKey: certificateKeys.all(bizId) });
    void queryClient.invalidateQueries({ queryKey: ['manage-cash-report', bizId] });
}

export async function fetchCertificates(finished: boolean, search: string, after?: GiftCertificate | null): Promise<GiftCertificateList> {
    const query = [
        `finished=${finished ? 1 : 0}`,
        search ? `search=${encodeURIComponent(search)}` : '',
        after ? `before=${encodeURIComponent(after.soldAt)}&beforeId=${encodeURIComponent(after.id)}` : '',
    ].filter(Boolean).join('&');
    const list = dataOf(await apiRequest<Envelope<GiftCertificateList>>(`${ROOT}?${query}`));
    if (!Array.isArray(list.items)) throw new Error('Certificates answer without a list');
    return list;
}

export async function fetchCertificate(id: string): Promise<GiftCertificateCard> {
    return dataOf(await apiRequest<Envelope<GiftCertificateCard>>(`${ROOT}/${encodeURIComponent(id)}`));
}

export type CertificateSale = { amount: number; paymentMethod: CertificatePayment; branchId: string | null; recipientName: string | null; giverName: string | null };

export const newCertificateKey = (): string => Crypto.randomUUID();

/** `key`: the same for a repeat of the same sale, so a lost answer never sells twice. */
export async function sellCertificate(bizId: string, sale: CertificateSale, key: string): Promise<GiftCertificate> {
    const data = dataOf(await businessCommand<Envelope<{ certificate?: GiftCertificate }>>(bizId, ROOT, { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(sale) }));
    if (!data.certificate) throw new Error('Sale answer without a certificate');
    return data.certificate;
}

export type CertificateChange =
    | { action: 'extend'; validUntil: string }
    | { action: 'reissue' }
    | { action: 'cancel'; reason: string; expectedRefund: number };

export async function changeCertificate(bizId: string, certificate: Pick<GiftCertificate, 'id' | 'version'>, { action, ...body }: CertificateChange): Promise<void> {
    dataOf(await businessCommand<Envelope<unknown>>(bizId, `${ROOT}/${encodeURIComponent(certificate.id)}/${action}`, {
        method: 'POST', body: JSON.stringify({ version: certificate.version, ...body }),
    }));
}

export async function fetchCertificateFinance(range: { dateFrom: string; dateTo: string }, branchId: string): Promise<GiftCertificateFinance> {
    const branch = branchId && branchId !== 'all' ? `&branchId=${encodeURIComponent(branchId)}` : '';
    const report = dataOf(await apiRequest<Envelope<GiftCertificateFinance>>(`/api/dashboard/finance/certificates?dateFrom=${range.dateFrom}&dateTo=${range.dateTo}${branch}`));
    if (!report.sales || !report.refunds || !report.used) throw new Error('Certificate report without sums');
    return report;
}

export const certificateLink = (code: string): string => certificateUrl(getMobileApiUrl(), code);
/** The same certificate opened on the website, where its picture and the sheet to print are. */
export const certificateWebPath = (code: string): string => `/dashboard/gift-certificates?code=${encodeURIComponent(code)}`;

export const CERTIFICATE_TONE: Record<CertificateState, Tone> = { active: 'success', used: 'neutral', expired: 'neutral', cancelled: 'danger' };
const PAYMENT_LABEL: Record<CertificatePayment, MobileI18nKey> = { cash: 'finance.payment.cash', card: 'finance.payment.card', transfer: 'finance.payment.transfer' };
export const certificatePayment = (method: CertificatePayment, t: Translate): string => t(PAYMENT_LABEL[method]);

/** A day later than `day` by `count`, and the same day a year later (28 February after the 29th): calendar dates, no time zone. */
export const addDays = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
export const addYear = (day: string): string => `${Number(day.slice(0, 4)) + 1}${day.slice(4) === '-02-29' ? '-02-28' : day.slice(4)}`;
