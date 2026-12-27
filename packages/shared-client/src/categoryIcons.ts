/**
 * The picture of a kind of service, by the words of its slug (`categories.slug`, Russian names in Latin letters): a category added
 * later gets one without a change here. The site and the app draw the same picture, each from its own icon set.
 */
export type CategoryIcon =
    | 'scissors' | 'hand' | 'eye' | 'sparkles' | 'flower' | 'pen' | 'paw' | 'medical' | 'phone' | 'car' | 'shirt' | 'camera' | 'sport'
    | 'book' | 'wrench' | 'store';

/** The first line that fits wins: «vetklinika» is about animals, «remont-telefonov» about phones. */
const WORDS: ReadonlyArray<readonly [CategoryIcon, RegExp]> = [
    ['paw', /(^|-)(vet|zoo|pet)|grum|zhivotn/],
    ['phone', /telefon|smartfon|phone/],
    ['scissors', /barber|parik|strizh|volos|hair/],
    ['hand', /manik|pedik|nogt|nogot|nail/],
    ['eye', /brov|resni|brow|lash|optik/],
    ['pen', /tatu|tattoo|pirsing/],
    ['sparkles', /kosmet|makiyazh|vizazh|krasot|epilya|depilya|shugar|beauty|makeup/],
    ['flower', /massazh|massage|(^|-)(spa|sauna|banya|bani)(-|$)/],
    ['medical', /stomat|klinik|vrach|medic|medits|dental|psiholog/],
    ['car', /avto|(^|-)(auto|car)|shinomont|detailing|moyka/],
    ['shirt', /atele|atelye|himchist|khimchist|odezhd|poshiv|prachech/],
    ['camera', /foto|photo|video/],
    ['sport', /fitnes|yoga|sport|trener|gym/],
    ['book', /repetit|uchit|kursy|shkol|yazyk/],
    ['wrench', /remont|master|santeh|elektrik|repair/],
];

export function categoryIcon(slug: string | null | undefined): CategoryIcon {
    const value = (slug ?? '').toLowerCase();
    return WORDS.find(([, words]) => words.test(value))?.[0] ?? 'store';
}
