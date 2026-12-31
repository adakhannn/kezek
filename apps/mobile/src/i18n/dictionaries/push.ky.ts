import type { pushRu } from './push.ru';

export const pushKy: Record<keyof typeof pushRu, string> = {
    'push.switch.label': 'Push-билдирмелер',
    'push.switch.hint': 'Ушул телефондо жазылуунун ырасталышы, жокко чыгарылышы жана эскертмелер. Telegram күйүк болсо, алар ошол жакка келет.',
    'push.denied.title': 'Билдирмелер өчүрүлгөн',
    'push.denied.message': 'Телефондун жөндөөлөрүнөн Kelchi үчүн билдирмелерге уруксат бериңиз.',
    'push.denied.openSettings': 'Жөндөөлөрдү ачуу',
    'push.offer.button': 'Билдирмелерди күйгүзүү',
    'push.offer.done': 'Билдирмелер күйгүзүлдү',
    'push.unsupported': 'Push-билдирмелер телефондогу Kelchi тиркемесинде гана иштейт.',
    'push.tokenUnavailable': 'Бул түзмөктө push туташкан жок. Интернетти текшерип, кийинчерээк кайра аракет кылыңыз; Android үчүн Google Play кызматтары керек.',
    'push.error': 'Жөндөөнү өзгөртүү мүмкүн болгон жок. Интернетти текшерип, кайра аракет кылыңыз.',
};
