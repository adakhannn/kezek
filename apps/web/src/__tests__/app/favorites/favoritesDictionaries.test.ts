import { en } from '@/app/_components/i18n/dictionaries/en';
import { favoritesEn } from '@/app/_components/i18n/dictionaries/favorites.en';
import { favoritesKy } from '@/app/_components/i18n/dictionaries/favorites.ky';
import { favoritesRu } from '@/app/_components/i18n/dictionaries/favorites.ru';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

/** The keys of favorites CONTRACT §6 (the app has the same ones). */
const CONTRACT_KEYS = [
    'favorites.title', 'favorites.add', 'favorites.remove', 'favorites.added', 'favorites.removed', 'favorites.pickBranch',
    'favorites.signIn', 'favorites.all', 'favorites.book', 'favorites.unavailable', 'favorites.empty', 'favorites.offline',
    'favorites.owner.count.one', 'favorites.owner.count.few', 'favorites.owner.count.many', 'favorites.owner.none',
];

test('every contract key in ru, ky and en, registered in the site dictionaries', () => {
    for (const key of CONTRACT_KEYS) {
        for (const dictionary of [favoritesRu, favoritesKy, favoritesEn] as Record<string, string>[]) {
            expect(dictionary[key]).toBeTruthy();
        }
        for (const dictionary of [ru, ky, en] as Record<string, string>[]) {
            expect(dictionary[key]).toBeTruthy();
        }
    }
    expect(ru['favorites.title']).toBe('Избранное');
    expect(ky['favorites.title']).toBe('Тандалгандар');
    expect(en['favorites.title']).toBe('Favorites');
});

test('Kyrgyz and English are translations, not Russian copies', () => {
    for (const [key, text] of Object.entries(favoritesKy)) {
        expect([key, text]).not.toEqual([key, (favoritesRu as Record<string, string>)[key]]);
    }
    for (const text of Object.values(favoritesEn)) {
        expect(text).not.toMatch(/[а-яё]/i);
    }
});
