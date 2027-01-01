import type { LineCertificate } from '@shared-client/giftCertificates';

import { apiRequest } from './api';

/**
 * POST /api/staff/shift/certificate (docs/GIFT_CERTIFICATES.md): a gift certificate on a saved line of an open shift; without a code it is
 * taken off. The master acts as the card in the header; the owner names the master with `staffId` and sends it as a command of their business.
 */
export async function setLineCertificate(
    body: { itemId: string; code: string | null; expectedRevision: number; staffId?: string },
    send: <T>(path: string, init: RequestInit & { headers?: Record<string, string> }) => Promise<T> = apiRequest,
): Promise<LineCertificate> {
    const response = await send<{ ok?: boolean; data?: LineCertificate; message?: string }>('/api/staff/shift/certificate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response?.ok || response.data?.itemId !== body.itemId || !Number.isSafeInteger(response.data.revision)) {
        throw new Error(response?.message || 'Certificate answer without the line');
    }
    return response.data;
}
