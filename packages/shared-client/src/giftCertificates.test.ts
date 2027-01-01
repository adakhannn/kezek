import { certificateCode, certificateUrl, parseCertificateSum, spellCertificateCode } from './giftCertificates';

const code = '7KQM2X9DVT4B';

describe('the code of a gift certificate', () => {
    it.each([
        ['typed in parts', '7KQM-2X9D-VT4B'],
        ['small letters and spaces', ' 7kqm 2x9d vt4b '],
        ['the address of the QR', 'https://kelchi.kg/g/7KQM2X9DVT4B'],
        ['the address with a tail', 'https://kelchi.kg/g/7KQM2X9DVT4B?utm=1#top'],
    ])('%s', (_name, text) => { expect(certificateCode(text)).toBe(code); });

    it('reads the letters people mix up as the digits', () => { expect(certificateCode('OIL0-2X9D-VT4B')).toBe('01102X9DVT4B'); });
    it.each([['too short', '7KQM2X9D'], ['too long', '7KQM2X9DVT4B7'], ['a letter that is never used', '7KQM2X9DVT4U'], ['empty', ''], ['nothing', null], ['another page', 'https://kelchi.kg/b/primer']])('%s is not a code', (_name, text) => {
        expect(certificateCode(text)).toBeNull();
    });
    it('is written in three parts and leads to its page', () => {
        expect(spellCertificateCode(code)).toBe('7KQM-2X9D-VT4B');
        expect(certificateUrl('https://kelchi.kg', code)).toBe('https://kelchi.kg/g/7KQM2X9DVT4B');
    });
});

describe('the sum typed by the owner', () => {
    it.each([['2 000', 2000], ['1', 1], ['1000000', 1_000_000]])('%s', (text, sum) => { expect(parseCertificateSum(text)).toBe(sum); });
    it.each(['', '0', '1000001', '99999999', '150,50', '150.5', '-5', 'abc'])('«%s» is not a sum', (text) => { expect(parseCertificateSum(text)).toBeNull(); });
});
