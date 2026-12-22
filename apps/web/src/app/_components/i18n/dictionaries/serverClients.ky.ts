import type { serverClientsRu } from './serverClients.ru';

// Kyrgyz server messages of the client card; see serverClients.ru.ts.
export const serverClientsKy: Record<keyof typeof serverClientsRu, string> = {
    'server.clients.invalid': 'Издөөнү же тандалган кардарды текшериңиз.',
    'server.clients.unauthorized': 'Кардарларды ачуу үчүн кириңиз.',
    'server.clients.forbidden': 'Бул кардарга кирүү укугуңуз жок.',
    'server.clients.notFound': 'Кардар табылган жок.',
    'server.clients.failed': 'Кардарларды жүктөө мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'server.clients.noteInvalid': 'Эскертме 1ден 1000 белгиге чейин болушу керек.',
    'server.clients.noteBadBooking': 'Бул жазылуу бул кардарга тиешелүү эмес.',
    'server.clients.noteNotFound': 'Эскертме табылган жок — балким, ал өчүрүлгөн.',
    'server.clients.noteForbidden': 'Өз эскертмелериңизди гана өзгөртүп же өчүрө аласыз.',
    'server.clients.noteConflict': 'Эскертме өзгөрдү, жаңыртыңыз.',
    'server.clients.noteFailed': 'Эскертмени сактоо мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'server.clients.pinnedInvalid': '1ден 200гө чейин жазылуу жөнөтүңүз.',
    'server.clients.mergeForbidden': 'Карточкаларды ээси гана бириктире алат.',
    'server.clients.mergeInvalid': 'Бул карточкаларды бириктирүүгө болбойт.',
    'server.clients.mergeFailed': 'Карточкаларды бириктирүү мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'server.clients.unmergeFailed': 'Карточкаларды ажыратуу мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'server.clients.deleteNotGuest': 'Аккаунту бар кардардын маалыматтары аккаунт менен кошо өчүрүлөт.',
    'server.clients.deleteHasUpcoming': 'Кардардын алдыдагы жазылуулары бар. Адегенде аларды жокко чыгарып, анан маалыматтарды өчүрүңүз.',
    'server.clients.deleteConfirmMismatch': 'Номердин акыркы 4 цифрасы дал келбейт.',
    'server.clients.deleteFailed': 'Кардардын маалыматтарын өчүрүү мүмкүн болгон жок. Кайра аракет кылыңыз.',
    'server.clients.lookupFailed': 'Издөө ишке ашкан жок. Кайра аракет кылыңыз.',
    'server.clients.importInvalid': 'Файлды текшериңиз: телефону бар 1ден 3000ге чейин сап керек.',
    'server.clients.importLimit': 'Файлдардан 20 000 кардар жүктөлгөн — андан көп кошууга болбойт.',
    'server.clients.importFailed': 'Кардарларды файлдан жүктөө болбой калды. Кайра аракет кылыңыз.',
};
