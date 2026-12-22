import { resolvePublicContacts, validatePublicContacts, visitContacts, whatsAppHref } from '@/lib/businessContacts';

describe('businessContacts', () => {
    it('normalizes business-owned public contacts', () => {
        expect(
            validatePublicContacts({
                contact_phone: ' +996 (555) 123-456 ',
                contact_whatsapp: '996 700 111 222',
                contact_email: ' HELLO@BUSINESS.KG ',
                website_url: 'https://business.kg',
            }),
        ).toEqual({
            ok: true,
            value: {
                contact_phone: '+996555123456',
                contact_whatsapp: '+996700111222',
                contact_email: 'hello@business.kg',
                website_url: 'https://business.kg/',
            },
        });
    });

    it('rejects unsafe website protocols', () => {
        const result = validatePublicContacts({ website_url: 'http://business.kg' });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.field).toBe('website_url');
    });

    it.each(['contact_phone', 'contact_whatsapp'] as const)(
        'rejects nonempty %s text that contains no phone digits',
        (field) => {
            for (const value of ['INVALID CONTACT TEST', '() -']) {
                expect(validatePublicContacts({ [field]: value })).toMatchObject({
                    ok: false,
                    field,
                });
            }
        },
    );

    it.each(['contact_phone', 'contact_whatsapp'] as const)(
        'rejects too-short %s digits',
        (field) => {
            expect(validatePublicContacts({ [field]: '+1' })).toMatchObject({
                ok: false,
                field,
            });
        },
    );

    it('allows empty optional contacts', () => {
        expect(validatePublicContacts({ contact_phone: '  ', contact_whatsapp: null })).toEqual({
            ok: true,
            value: {
                contact_phone: null,
                contact_whatsapp: null,
                contact_email: null,
                website_url: null,
            },
        });
    });

    it('uses branch overrides and business fallbacks per field', () => {
        expect(
            resolvePublicContacts(
                { contact_phone: '+996555000000', contact_email: 'hello@business.kg' },
                { contact_phone: '+996700000000', inherit_business_contacts: true },
            ),
        ).toMatchObject({
            phone: '+996700000000',
            email: 'hello@business.kg',
            source: 'branch',
        });
    });

    it('does not leak business contacts when inheritance is disabled', () => {
        expect(
            resolvePublicContacts(
                { contact_phone: '+996555000000' },
                { inherit_business_contacts: false },
            ),
        ).toEqual({
            phone: null,
            whatsapp: null,
            email: null,
            website: null,
            source: 'none',
        });
    });

    // docs/BUGS.md B-041: the visit page, the app and the messages knew only the old businesses.phones.
    it.each([
        ['the branch first, then the old list', { contact_phone: '+1', phones: ['+2', '+1'] }, { contact_phone: '+3' }, { phone: '+3', whatsapp: '+3', phones: ['+3', '+2', '+1'] }],
        ['the business\'s own number and WhatsApp', { contact_phone: '+1', contact_whatsapp: '+9', phones: null }, null, { phone: '+1', whatsapp: '+9', phones: ['+1'] }],
        ['an old business: its list', { phones: [' +2 ', ''] }, { inherit_business_contacts: true }, { phone: '+2', whatsapp: '+2', phones: ['+2'] }],
        ['a branch on its own: nothing of the business', { contact_phone: '+1', phones: ['+2'] }, { inherit_business_contacts: false }, { phone: null, whatsapp: null, phones: [] }],
        ['no business read', null, null, { phone: null, whatsapp: null, phones: [] }],
    ])('visitContacts: %s', (_name, business, branch, expected) => {
        expect(visitContacts(business, branch)).toEqual(expected);
    });

    it('builds a WhatsApp deep link without formatting symbols', () => {
        expect(whatsAppHref('+996 (700) 111-222')).toBe('https://wa.me/996700111222');
    });
});
