import { categoryIcon } from './categoryIcons';
import { SERVICE_TEMPLATES } from './serviceTemplates';

describe('categoryIcon', () => {
    it.each([
        ['barbershop', 'scissors'], ['zhenskaya-parikmaherskaya', 'scissors'], ['brovi-resnitsy', 'eye'], ['manikyur-pedikyur', 'hand'],
        ['kosmetologiya', 'sparkles'], ['massazh', 'flower'], ['vetklinika', 'paw'], ['remont-telefonov', 'phone'], ['avtomoyka', 'car'],
        ['atelye', 'shirt'], ['stomatologiya', 'medical'], ['remont-obuvi', 'wrench'], ['MASSAZH', 'flower'],
    ])('%s: %s', (slug, icon) => {
        expect(categoryIcon(slug)).toBe(icon);
    });

    it('a kind nobody has thought of, or none at all, is a shop', () => {
        for (const slug of ['constructor', '', null, undefined]) expect(categoryIcon(slug)).toBe('store');
    });

    it('every category with ready-made services has a picture of its own', () => {
        for (const slug of Object.keys(SERVICE_TEMPLATES)) expect([slug, categoryIcon(slug)]).not.toEqual([slug, 'store']);
    });
});
