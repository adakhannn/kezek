// «Избранное» (favorites SPEC A, CONTRACT §5A, §6): hearts, the home block, the cabinet list and the owner counts.
// The same keys and texts as the app's apps/mobile/src/i18n/dictionaries/favorites.* (the app is the source); a test keeps them equal.
import type { favoritesRu } from './favorites.ru';

export const favoritesKy: Record<keyof typeof favoritesRu, string> = {
    'favorites.title': 'Тандалгандар',
    'favorites.add': 'Тандалгандарга кошуу',
    'favorites.remove': 'Тандалгандардан алып салуу',
    'favorites.added': 'Тандалгандарга кошулду',
    'favorites.removed': 'Тандалгандардан алынды',
    'favorites.pickBranch': 'Кайсы филиалды кошосуз?',
    'favorites.pickBranchHint': 'Филиалдарды белгилеңиз — алар «Тандалгандарда» пайда болот.',
    'favorites.signIn': 'Тандалгандарга сактоо үчүн кириңиз',
    'favorites.book': 'Жазылуу',
    'favorites.unavailable': 'Мындан ары жазылуу кабыл алынбайт',
    'favorites.empty': 'Тейлөө жайынын барагындагы ♡ белгисин басыңыз — ал ушул жерде пайда болот',
    'favorites.emptyTitle': 'Азырынча бош',
    'favorites.emptyAction': 'Каталогду ачуу',
    'favorites.offline': 'Интернет жок — сакталган жок',
    'favorites.error': 'Сакталган жок. Кайра аракет кылыңыз.',
    'favorites.loadError': 'Тандалгандар жүктөлгөн жок',
    'favorites.addA11y': '{name} тандалгандарга кошуу',
    'favorites.removeA11y': '{name} тандалгандардан алып салуу',
    'favorites.bookA11y': '{name}: жазылуу',
    'favorites.openSalon': 'Тейлөө жайынын барагын ачат',
    'favorites.cabinetHint': 'Сиз сактаган тейлөө жайлары',
    'favorites.count.one': '{count} тейлөө жайы',
    'favorites.count.few': '{count} тейлөө жайы',
    'favorites.count.many': '{count} тейлөө жайы',
    'favorites.owner.count.one': '{count} кардардын тандалгандарында',
    'favorites.owner.count.few': '{count} кардардын тандалгандарында',
    'favorites.owner.count.many': '{count} кардардын тандалгандарында',
    'favorites.owner.none': 'Азырынча эч кимдин тандалгандарында жок',
};
