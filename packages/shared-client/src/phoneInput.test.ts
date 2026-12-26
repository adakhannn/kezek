import { bookingSearchTerm, clientContactPhone, editPhoneField, isPhoneIncomplete, phoneCaretFromEnd, phoneFieldView, phoneSearchDigits, phoneToSend, readablePhone } from './phoneInput';

/** Types a text one character at a time at the end of the field, as a person does. */
function typed(text: string): string {
    let value = '';
    for (const char of text) {
        const shown = phoneFieldView(value).text;
        value = editPhoneField(shown, shown + char);
    }
    return value;
}
const pasted = (text: string, previous = '') => editPhoneField(previous, text);

const KG = '+996555123456';

describe('phone field model', () => {
    test.each(['555123456', '0555123456', '996555123456', '+996555123456', '+996 555 12-34-56', '0996555123456', '9960555123456', '+9960555123456', '555 123 456'])(
        'typing or pasting %s gives the E.164 number', (text) => {
            expect(typed(text)).toBe(KG);
            expect(pasted(text)).toBe(KG);
        });

    test('pasted texts of contacts and messages', () => {
        for (const text of ['00996555123456', ' тел.: 0555-12-34-56', '‪+996 (555) 12-34-56‬', ' +996 555 123 456']) expect(pasted(text)).toBe(KG);
        // into a half-typed field, and over a whole one
        expect(editPhoneField('555', '555+996555123456')).toBe(KG);
        expect(editPhoneField('700 111 222', '0555123456')).toBe(KG);
    });

    test('a number of another country', () => {
        expect(typed('+77011234567')).toBe('+77011234567');
        expect(pasted('+7 (701) 123-45-67')).toBe('+77011234567');
        expect(typed('77011234567')).toBe('+77011234567');
        expect(pasted('87011234567')).toBe('+77011234567');
        expect(pasted('998901234567')).toBe('+998901234567');
        expect(pasted('00998901234567')).toBe('+998901234567');
        expect(typed('+1 202 555 0143')).toBe('+12025550143');
        expect(phoneFieldView('+77011234567')).toEqual({ local: false, text: '+7 701 123 45 67' });
        expect(phoneFieldView('+998901234567')).toEqual({ local: false, text: '+998901234567' });
        // «+» alone keeps the field international; +996 goes back to the local form; clearing too
        expect(phoneFieldView(typed('+'))).toEqual({ local: false, text: '+' });
        expect(phoneFieldView(typed('+996'))).toEqual({ local: true, text: '' });
        expect(editPhoneField('+', '')).toBe('');
        // «+» typed before a number already in the field
        expect(editPhoneField('770 112 345', '+770 112 345')).toBe('+770112345');
        expect(editPhoneField('555', '555+')).toBe('+996555');
    });

    test('too many digits are never cut to a valid number', () => {
        const value = typed('5551234567');
        expect(value).toBe('+9965551234567');
        expect(phoneFieldView(value)).toEqual({ local: true, text: '555 123 4567' });
        expect(isPhoneIncomplete(value)).toBe(true);
        expect(isPhoneIncomplete(typed('55512345678'))).toBe(true);
        expect(isPhoneIncomplete(pasted('0555123456, 0700123456'))).toBe(true);
    });

    test('saved values open as they are', () => {
        expect(phoneFieldView(null)).toEqual({ local: true, text: '' });
        for (const saved of [KG, '996555123456', '0555 12-34-56']) expect(phoneFieldView(saved)).toEqual({ local: true, text: '555 123 456' });
        expect(phoneFieldView('+99655')).toEqual({ local: true, text: '55' });
        expect(phoneFieldView('уточнить')).toEqual({ local: false, text: 'уточнить' });
    });

    test('deleting across a group space takes the digit', () => {
        expect(editPhoneField('555 123', '555123')).toBe('+99655123');
        expect(editPhoneField('555 123', '555123', { forwardDelete: true })).toBe('+99655523');
        expect(editPhoneField('555 1', '555 ')).toBe('+996555');
        expect(editPhoneField('5', '')).toBe('');
    });

    test('caret keeps its place from the end', () => {
        expect(phoneCaretFromEnd('555 123 456', 0)).toBe(11);
        expect(phoneCaretFromEnd('555 123 456', 3)).toBe(7);
        expect(phoneCaretFromEnd('555 123 456', 4)).toBe(6);
        expect(phoneCaretFromEnd('555 123 456', 9)).toBe(0);
    });

    test('the bookings search: a local number without its 0, a booking number as typed', () => {
        expect(bookingSearchTerm('0555 12-34-56')).toBe('555123456');
        for (const query of ['05551234', '0a3f', '555 123', 'Айгуль', '+996555']) expect(bookingSearchTerm(query)).toBe(query);
    });

    test('whom the salon calls: the profile, then the sign-in number; else the client is asked, with the confirmed WhatsApp number offered', () => {
        expect(clientContactPhone({ profilePhone: '0555 123 456', accountPhone: '996700000001', whatsappPhone: '+996700000002', whatsappVerified: true }).phone).toBe(KG);
        // Supabase Auth keeps the number without its «+».
        expect(clientContactPhone({ profilePhone: 'нет', accountPhone: '996700000001' }).phone).toBe('+996700000001');
        expect(clientContactPhone({ profilePhone: null, accountPhone: '', whatsappPhone: '+996700000002', whatsappVerified: true })).toEqual({ phone: null, suggested: '+996700000002' });
        for (const known of [{ whatsappPhone: '+996700000002', whatsappVerified: false }, { whatsappPhone: null, whatsappVerified: true }, {}]) {
            expect(clientContactPhone(known)).toEqual({ phone: null, suggested: '' });
        }
    });

    test('a saved number for reading: in groups, with the country; another text as it is', () => {
        for (const saved of [KG, '996555123456', '0555 12-34-56']) expect(readablePhone(saved)).toBe('+996 555 123 456');
        expect(readablePhone('+77011234567')).toBe('+7 701 123 45 67');
        expect(readablePhone('уточнить')).toBe('уточнить');
        for (const nothing of [null, undefined, '', '  ']) expect(readablePhone(nothing)).toBe('');
    });

    test('phoneToSend and phoneSearchDigits', () => {
        expect(phoneToSend('0555 12-34-56')).toBe(KG);
        expect(phoneToSend(' 12 ')).toBe('12');
        for (const query of ['0555 123', '555 123']) expect(phoneSearchDigits(query)).toBe('555123');
        expect(phoneSearchDigits('+996 555 12-34-56')).toBe('996555123456');
        expect(phoneSearchDigits('555-12-34-56')).toBe('555123456');
        for (const query of ['Айгуль', 'a@b.kg', '1234-5678', '12', '']) expect(phoneSearchDigits(query)).toBeNull();
    });
});
