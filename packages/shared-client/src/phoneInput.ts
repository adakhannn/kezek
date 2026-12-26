/**
 * The model of the phone field of the website and the app: +996 is already shown, the person types the
 * 9 digits («555 123 456»), and a number of another country starts with «+». The field's value is the
 * same string the forms always sent: `+996555123456` (or `+77011234567`), partly typed while typing.
 * What is a valid number is decided by normalizePhoneE164 only.
 */
import { E164_NATIONAL_DIGITS, normalizePhoneE164 } from './validation';

export const LOCAL_PHONE_CODE = '996';
export const LOCAL_PHONE_PREFIX = `+${LOCAL_PHONE_CODE}`;
export const LOCAL_PHONE_PLACEHOLDER = '555 123 456';
const LOCAL_DIGITS = E164_NATIONAL_DIGITS[LOCAL_PHONE_CODE];
/** One digit more than E.164 allows: a longer text stays visibly wrong instead of being cut to a «valid» number. */
const MAX_DIGITS = 16;

export type PhoneFieldView = {
    /** True: the field shows «+996» before the text; false: the text holds the whole number. */
    local: boolean;
    text: string;
};

const digitsOf = (value: string) => value.replace(/\D/g, '');

function groupLocal(digits: string): string {
    return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)].filter(Boolean).join(' ');
}

/** «+7 701 123 45 67» for Russia and Kazakhstan; other countries group digits in their own ways, so they stay plain. */
function groupForeign(digits: string): string {
    if (!digits.startsWith('7')) return `+${digits}`;
    return `+${[digits.slice(0, 1), digits.slice(1, 4), digits.slice(4, 7), digits.slice(7, 9), digits.slice(9)].filter(Boolean).join(' ')}`;
}

/** What the field shows for a value. A saved text that is not a number («уточнить») is shown as it is. */
export function phoneFieldView(value: string | null | undefined): PhoneFieldView {
    const raw = (value ?? '').trim();
    if (!raw) return { local: true, text: '' };
    const number = normalizePhoneE164(raw) ?? (/^\+\d*$/.test(raw) ? raw : null);
    if (number === null) return { local: false, text: raw };
    const digits = number.slice(1);
    return digits.startsWith(LOCAL_PHONE_CODE)
        ? { local: true, text: groupLocal(digits.slice(LOCAL_PHONE_CODE.length)) }
        : { local: false, text: groupForeign(digits) };
}

/** A saved number for reading: «+996 555 123 456»; a text that is not a number stays as it is. */
export function readablePhone(value: string | null | undefined): string {
    const { local, text } = phoneFieldView(value);
    return local && text ? `${LOCAL_PHONE_PREFIX} ${text}` : text;
}

/** A national number typed or pasted without «+»: 555…, 0555…, 996555…, and 8701… / 7701… of Kazakhstan and Russia. */
function localValue(digits: string, pasted: boolean): string {
    let rest = digits.replace(/^0+/, '');
    if (rest.startsWith(LOCAL_PHONE_CODE) && rest.length >= LOCAL_PHONE_CODE.length + LOCAL_DIGITS) {
        rest = rest.slice(LOCAL_PHONE_CODE.length).replace(/^0+/, '');
    } else if (rest.length === 11 && /^[78]/.test(rest)) {
        return `+7${rest.slice(1)}`;
    } else if (pasted && rest.length >= 11) {
        return `+${rest.slice(0, MAX_DIGITS)}`;
    }
    return rest ? `${LOCAL_PHONE_PREFIX}${rest.slice(0, MAX_DIGITS - LOCAL_PHONE_CODE.length)}` : '';
}

/**
 * The new value after the text of the field changed from `previous` to `next` (typing, deleting, paste,
 * autofill, a contact). Nothing is cut off silently: too many digits stay in the field and are an error.
 */
export function editPhoneField(previous: string, next: string, options: { forwardDelete?: boolean } = {}): string {
    let text = next;
    if (next.length === previous.length - 1 && digitsOf(next) === digitsOf(previous)) {
        // Only a space between the groups was deleted: the person means the digit next to it.
        let at = 0;
        while (at < next.length && next[at] === previous[at]) at += 1;
        if (previous[at] === ' ') {
            text = options.forwardDelete
                ? next.slice(0, at) + next.slice(at + 1)
                : next.slice(0, Math.max(0, at - 1)) + next.slice(at);
        }
    }
    const plus = text.lastIndexOf('+');
    if (plus >= 0) {
        const after = digitsOf(text.slice(plus));
        // A «+» typed in the middle of a number means nothing; a whole number pasted there replaces it.
        if (!digitsOf(text.slice(0, plus)) || after.length >= 8) {
            if (after.startsWith(LOCAL_PHONE_CODE)) return localValue(after.slice(LOCAL_PHONE_CODE.length), false);
            if (after.startsWith('0')) return localValue(after, false);
            return `+${after.slice(0, MAX_DIGITS)}`;
        }
        if (text.trimStart().startsWith('+')) return `+${digitsOf(text).slice(0, MAX_DIGITS)}`;
    }
    const digits = digitsOf(text);
    return /^\s*00[1-9]/.test(text) && digits.length >= 10
        ? editPhoneField('', `+${digits.slice(2)}`)
        : localValue(digits, digits.length - digitsOf(previous).length >= 2);
}

/** Something is typed, but it is not a whole number yet (or it is too long). */
export function isPhoneIncomplete(value: string | null | undefined): boolean {
    return Boolean(value?.trim()) && normalizePhoneE164(value) === null;
}

/** The E.164 form to send; a text that is not a number goes as typed, and the server refuses it. */
export function phoneToSend(value: string | null | undefined): string {
    return normalizePhoneE164(value) ?? (value ?? '').trim();
}

/**
 * The number a business gets with the booking of a signed-in client: the profile's, else the one the account signs in with.
 * Without either the client is asked for one before booking, with a confirmed WhatsApp number already filled in. The database
 * is less strict (private.client_contact_phone, 20261231670000): it takes the confirmed WhatsApp number by itself, for the
 * chats and an installed app, and refuses only a booking of an account with no number at all.
 */
export function clientContactPhone(known: {
    profilePhone?: string | null;
    accountPhone?: string | null;
    whatsappPhone?: string | null;
    whatsappVerified?: boolean | null;
}): { phone: string | null; suggested: string } {
    return {
        phone: normalizePhoneE164(known.profilePhone) ?? normalizePhoneE164(known.accountPhone),
        suggested: (known.whatsappVerified && normalizePhoneE164(known.whatsappPhone)) || '',
    };
}

/** Where the caret stands when `digitsAfter` digits are to its right (counted from the end: prefixes come and go). */
export function phoneCaretFromEnd(text: string, digitsAfter: number): number {
    let left = digitsAfter;
    let at = text.length;
    while (at > 0 && left > 0) {
        at -= 1;
        if (/\d/.test(text[at])) left -= 1;
    }
    while (at > 0 && text[at - 1] === ' ') at -= 1;
    return at;
}

/**
 * What to look for when a search text is a phone: its digits without the leading 0 of a local number, so
 * «0555 123» and «555 123» both find +996555123456. Null when the text is not a phone (a name, an e-mail, an id).
 */
export function phoneSearchDigits(query: string): string | null {
    const text = query.trim();
    if (!/^\+?[\d\s().-]+$/.test(text)) return null;
    const digits = digitsOf(text).replace(/^0+/, '');
    // «1234-5678» may be a part of an id; a phone written with dashes has 9 digits or more, or a «+» or a 0.
    if (text.includes('-') && !/^[+0(]/.test(text) && digits.length < LOCAL_DIGITS) return null;
    return digits.length >= 3 ? digits : null;
}

/**
 * «0555 123 456» finds +996555123456: the SQL of the bookings list looks for the typed digits, so the leading 0 goes.
 * Eight digits stay: they may be the short number of a booking.
 */
export function bookingSearchTerm(search: string): string {
    return /^0(?!\d{7}$)/.test(search) ? phoneSearchDigits(search) ?? search : search;
}
