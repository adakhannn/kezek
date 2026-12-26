import { categoryName } from './categoryNames';
import { SERVICE_TEMPLATES } from './serviceTemplates';

describe('categoryName', () => {
    it('says a known category in the language of the page', () => {
        expect(categoryName('brovi-resnitsy', 'Брови и ресницы', 'ru')).toBe('Брови и ресницы');
        expect(categoryName('brovi-resnitsy', 'Брови и ресницы', 'ky')).toBe('Каш жана кирпик');
        expect(categoryName('brovi-resnitsy', 'Брови и ресницы', 'en')).toBe('Brows and lashes');
    });

    it('keeps the Russian name of a category added later, and the slug when there is no name at all', () => {
        expect(categoryName('avtoservis', ' Автосервис ', 'en')).toBe('Автосервис');
        expect(categoryName('avtoservis', null, 'ky')).toBe('avtoservis');
        expect(categoryName('constructor', 'Конструктор', 'en')).toBe('Конструктор');
    });

    it('knows every category that has ready-made services', () => {
        for (const slug of Object.keys(SERVICE_TEMPLATES)) {
            for (const locale of ['ky', 'en'] as const) expect(categoryName(slug, null, locale)).not.toBe(slug);
        }
    });
});
