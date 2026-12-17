/**
 * What an administrator sees instead of a client's number: the last four digits («•••• 12 34»), enough to recognise a caller.
 * The whole number comes one at a time from POST /api/administrator/bookings/[id]/phone. Null when there is no number.
 */
export function maskClientPhone(phone: string | null | undefined): string | null {
    const digits = (phone ?? '').replace(/\D/g, '');
    if (digits.length < 7) return digits ? '••••' : null;
    return `•••• ${digits.slice(-4, -2)} ${digits.slice(-2)}`;
}
