import { favoritesEn as mobileEn } from '../../../../../mobile/src/i18n/dictionaries/favorites.en';
import { favoritesKy as mobileKy } from '../../../../../mobile/src/i18n/dictionaries/favorites.ky';
import { favoritesRu as mobileRu } from '../../../../../mobile/src/i18n/dictionaries/favorites.ru';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { favoritesEn } from '@/app/_components/i18n/dictionaries/favorites.en';
import { favoritesKy } from '@/app/_components/i18n/dictionaries/favorites.ky';
import { favoritesRu } from '@/app/_components/i18n/dictionaries/favorites.ru';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

/** The keys of favorites CONTRACT §6. */
const CONTRACT_KEYS = [
    'favorites.title', 'favorites.add', 'favorites.remove', 'favorites.added', 'favorites.removed', 'favorites.pickBranch',
    'favorites.signIn', 'favorites.all', 'favorites.book', 'favorites.unavailable', 'favorites.empty', 'favorites.offline',
    'favorites.owner.count.one', 'favorites.owner.count.few', 'favorites.owner.count.many', 'favorites.owner.none',
];

test('the same keys and texts as the app (favorites.*), in ru, ky and en (CONTRACT §6)', () => {
    expect(favoritesRu).toEqual(mobileRu);
    expect(favoritesKy).toEqual(mobileKy);
    expect(favoritesEn).toEqual(mobileEn);
});

test('every contract key registered in the site dictionaries of every locale', () => {
    for (const key of CONTRACT_KEYS) {
        for (const dictionary of [ru, ky, en] as Record<string, string>[]) {
            expect([key, Boolean(dictionary[key])]).toEqual([key, true]);
        }
    }
    expect([ru['favorites.title'], ky['favorites.title'], en['favorites.title']]).toEqual(['Избранное', 'Тандалгандар', 'Favorites']);
    for (const text of Object.values(favoritesEn)) expect(text).not.toMatch(/[а-яё]/i);
});
