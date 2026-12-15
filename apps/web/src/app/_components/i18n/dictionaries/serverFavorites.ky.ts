import type { serverFavoritesRu } from './serverFavorites.ru';

// Kyrgyz server messages of favorites («Тандалгандар»); see serverFavorites.ru.ts.
export const serverFavoritesKy: Record<keyof typeof serverFavoritesRu, string> = {
    'server.favorites.unavailable': 'Тандалгандар азырынча жеткиликсиз.',
    'server.favorites.invalid': 'Сурамдын маалыматтарын текшериңиз.',
    'server.favorites.unauthorized': 'Тандалгандарга сактоо үчүн аккаунтка кириңиз.',
    'server.favorites.notFound': 'Филиал табылган жок же мындан ары жазылууларды кабыл албайт.',
    'server.favorites.limit': 'Тандалгандарда {limit} тейлөө жайы бар — жаңысын кошуу үчүн бирөөнү алып салыңыз.',
    'server.favorites.busy': 'Тандалгандар азыр жаңыртылып жатат. Бир нече секунддан кийин кайталаңыз.',
    'server.favorites.failed': 'Тандалгандарды жаңыртуу мүмкүн болгон жок. Дагы бир жолу аракет кылыңыз.',
};
