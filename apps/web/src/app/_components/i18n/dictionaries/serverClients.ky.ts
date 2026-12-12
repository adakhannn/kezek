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
};
