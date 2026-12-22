// apps/web/src/lib/senders/sms.ts
import { normalizePhoneE164 } from '@shared-client/validation';

/**
 * E.164 or null for an implausible number (the shared rule of normalizePhoneE164: 8..15 digits,
 * +996 with exactly 9 national digits, Kyrgyz local forms get +996). It used to prefix '+' to anything.
 */
export function normalizePhoneToE164(input?: string | null): string | null {
    return normalizePhoneE164(input);
}
