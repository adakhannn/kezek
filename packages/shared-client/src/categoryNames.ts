type Names = { ky: string; en: string };

/**
 * A category is a row of `categories` with a Russian name only. These are the other two languages of the ones Kelchi started with; a
 * category added later keeps its Russian name until it gets a line here. Keys are `categories.slug`.
 */
const NAMES: ReadonlyMap<string, Names> = new Map([
    ['barbershop', { ky: 'Барбершоп', en: 'Barbershop' }],
    ['brovi-resnitsy', { ky: 'Каш жана кирпик', en: 'Brows and lashes' }],
    ['zhenskaya-parikmaherskaya', { ky: 'Аялдар чачтарачканасы', en: 'Women’s hair salon' }],
    ['kosmetologiya', { ky: 'Косметология', en: 'Skincare' }],
    ['manikyur-pedikyur', { ky: 'Маникюр жана педикюр', en: 'Manicure and pedicure' }],
    ['massazh', { ky: 'Массаж', en: 'Massage' }],
]);

/** The name to show for a category; without any name it is the slug, so that a choice never looks empty. */
export function categoryName(slug: string, nameRu: string | null | undefined, locale: 'ru' | 'ky' | 'en'): string {
    return (locale === 'ru' ? null : NAMES.get(slug)?.[locale]) ?? (nameRu?.trim() || slug);
}
