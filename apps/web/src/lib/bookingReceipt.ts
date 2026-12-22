import type { BranchContactFields, PublicContactFields } from '@/lib/businessContacts';

/**
 * What booking_receipt_public tells of the salon (20261231600000): the same as its public page. The guest's booking page
 * and the calendar file read it.
 */
export type ReceiptSalon = Pick<PublicContactFields, 'contact_phone' | 'contact_whatsapp'> & {
    name: string | null;
    /** Null when the salon's page does not open. */
    slug: string | null;
    phones: string[] | null;
    branch: (BranchContactFields & { name: string | null; address: string | null; lat: number | null; lon: number | null }) | null;
};

/** Null on a database without the column. */
export function receiptSalon(row: object | null | undefined): ReceiptSalon | null {
    const salon = (row as { salon?: unknown } | null | undefined)?.salon;
    return salon && typeof salon === 'object' && !Array.isArray(salon) ? salon as ReceiptSalon : null;
}
