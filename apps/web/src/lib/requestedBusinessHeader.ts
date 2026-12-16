/**
 * The header with the business on screen (docs/api/BUSINESS_WORKFLOWS.md). Another tab may have switched the current
 * business since the form was opened; the server then answers 409 business_mismatch and changes nothing.
 * For browser code; the server's check is businessMismatchResponse.
 */
export const REQUESTED_BIZ_HEADER = 'x-kezek-biz-id';

export function bizHeaders(bizId: string | null | undefined): Record<string, string> {
    return bizId ? { [REQUESTED_BIZ_HEADER]: bizId } : {};
}
