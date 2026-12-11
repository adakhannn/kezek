import type { serverClientsRu } from './serverClients.ru';

// Kyrgyz server messages of the client card; see serverClients.ru.ts.
export const serverClientsKy: Record<keyof typeof serverClientsRu, string> = {
    'server.clients.invalid': 'Издөөнү же тандалган кардарды текшериңиз.',
    'server.clients.unauthorized': 'Кардарларды ачуу үчүн кириңиз.',
    'server.clients.forbidden': 'Бул кардарга кирүү укугуңуз жок.',
    'server.clients.notFound': 'Кардар табылган жок.',
    'server.clients.failed': 'Кардарларды жүктөө мүмкүн болгон жок. Кайра аракет кылыңыз.',
};
