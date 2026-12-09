// «Избранное» (favorites SPEC A, CONTRACT §5A, §6): hearts, the home block, the cabinet list and the owner counts.
// The same keys and texts as the app's apps/mobile/src/i18n/dictionaries/favorites.*; a test keeps them equal.
import type { favoritesRu } from './favorites.ru';

export const favoritesKy: Record<keyof typeof favoritesRu, string> = {
    'favorites.title': 'Тандалгандар',
    'favorites.add': 'Тандалгандарга кошуу',
    'favorites.remove': 'Тандалгандардан алып салуу',
    'favorites.added': 'Тандалгандарга кошулду',
    'favorites.removed': 'Тандалгандардан алынды',
    'favorites.pickBranch': 'Кайсы филиалды кошосуз?',
    'favorites.signIn': 'Салондорду сактоо үчүн кириңиз',
    'favorites.all': 'Баары',
    'favorites.book': 'Жазылуу',
    'favorites.unavailable': 'Мындан ары жазылуу кабыл алынбайт',
    'favorites.empty': 'Салон бетинде ♡ басыңыз, ошондо ал ушул жерде пайда болот',
    'favorites.offline': 'Интернет жок — сакталган жок',
    'favorites.error': 'Сактоо мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'favorites.owner.count.one': '{count} кардардын тандалгандарында',
    'favorites.owner.count.few': '{count} кардардын тандалгандарында',
    'favorites.owner.count.many': '{count} кардардын тандалгандарында',
    'favorites.owner.none': 'Азырынча эч кимдин тандалгандарында жок',
};
