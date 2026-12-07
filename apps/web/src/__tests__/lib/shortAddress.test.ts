import { shortAddress } from '@/lib/shortAddress';

describe('shortAddress', () => {
    it('drops the administrative parts a geocoder puts in front', () => {
        expect(shortAddress('город республиканского подчинения Ош, Толойконский айылный аймак, село Толойкон, улица Ленина, 12'))
            .toBe('улица Ленина, 12');
        expect(shortAddress('Кыргызстан, Ош, улица Алымбека датки, 212')).toBe('улица Алымбека датки, 212');
    });

    it('keeps short addresses as they are and handles empty values', () => {
        expect(shortAddress('ул. Курманжан датки, 5')).toBe('ул. Курманжан датки, 5');
        expect(shortAddress('  ')).toBeNull();
        expect(shortAddress(null)).toBeNull();
    });

    it('falls back to the last two parts when every part looks administrative', () => {
        expect(shortAddress('Кыргызстан, Ошская область, Ош')).toBe('Ошская область, Ош');
    });
});
