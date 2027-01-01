/**
 * Gift certificates on a sum (docs/GIFT_CERTIFICATES.md), the same on the site and in the app. Every sum is counted by the
 * database; here are only the shapes of its answers, the sums offered at a sale and the code as people read and type it.
 */
export const CERTIFICATE_SUMS = [1000, 2000, 3000] as const;
export const MAX_CERTIFICATE_SUM = 1_000_000;
export const MAX_CERTIFICATE_NAME = 80;
/** The owner may extend a certificate up to so many days ahead. */
export const MAX_CERTIFICATE_DAYS = 1830;

export const CERTIFICATE_PAYMENTS = ['cash', 'card', 'transfer'] as const;
export type CertificatePayment = (typeof CERTIFICATE_PAYMENTS)[number];
/** used: nothing is left; expired: the term is over, the owner may extend it; cancelled: the remainder was given back. */
export type CertificateState = 'active' | 'used' | 'expired' | 'cancelled';

export type GiftCertificate = {
    id: string; code: string; version: number;
    amount: number; left: number; used: number;
    paymentMethod: CertificatePayment; recipientName: string | null; giverName: string | null;
    /** The last day it pays, YYYY-MM-DD. */
    validUntil: string; soldAt: string; branchId: string | null;
    cancelledAt: string | null; refundAmount: number | null; cancelReason: string | null;
    state: CertificateState;
};

export type GiftCertificateUse = { id: string; date: string; amount: number; serviceName: string | null; price: number; staffName: string | null };
export type GiftCertificateEvent = {
    kind: 'sold' | 'line' | 'extended' | 'reissued' | 'cancelled';
    /** For a line: what was taken off, or given back (below zero). */
    at: string; amount: number | null; validUntil: string | null; actorName: string | null; staffName: string | null;
};
export type GiftCertificateCard = GiftCertificate & {
    soldByName: string | null;
    /** A line of a shift that is still open holds a part: it cannot be cancelled yet. */
    inOpenShift: boolean;
    uses: GiftCertificateUse[]; events: GiftCertificateEvent[];
};
export type GiftCertificateList = {
    items: GiftCertificate[]; hasMore: boolean;
    /** What the certificates that can still pay have left: what the business owes its guests. */
    owed: number; active: number; finished: number;
};

/** What whoever has the code sees. */
export type GiftCertificatePage = Pick<GiftCertificate, 'code' | 'amount' | 'left' | 'used' | 'recipientName' | 'giverName' | 'validUntil' | 'state'> & {
    bizId: string; bizName: string; bizSlug: string;
    /** The reader works there as this master; they or the owner may take the sum off. */
    staffId: string | null; manager: boolean;
};

type ByPayment = { count: number; total: number } & Record<CertificatePayment, number>;
export type GiftCertificateFinance = {
    dateFrom: string; dateTo: string; branchId: string | null; asOf: string;
    sales: ByPayment; refunds: ByPayment; used: { count: number; total: number };
    advanceRemaining: number; advanceCertificates: number; expiredUnused: number;
};

/** A line of a shift after a certificate was put on it or taken off. */
export type LineCertificate = { itemId: string; certificateId: string | null; certificateAmount: number; left: number | null; revision: number };

const ALPHABET = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** The code out of what was typed, read by a camera or pasted: the letters a person mixes up are read as the digits. Null: not a code. */
export function certificateCode(text: string | null | undefined): string | null {
    if (!text) return null;
    const own = /\/g\/([^/?#]+)/i.exec(text)?.[1] ?? text;
    const code = own.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    return ALPHABET.test(code) ? code : null;
}

/** «7KQM-2X9D-VT4B»: three short parts are easier to read out and to type. */
export const spellCertificateCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');

export const certificateUrl = (origin: string, code: string): string => `${origin}/g/${code}`;

/** A whole number of som a certificate may be sold for, out of «2 000»; null otherwise. */
export function parseCertificateSum(text: string): number | null {
    const value = text.replace(/\s/g, '');
    if (!/^\d{1,7}$/.test(value)) return null;
    const sum = Number(value);
    return sum >= 1 && sum <= MAX_CERTIFICATE_SUM ? sum : null;
}
