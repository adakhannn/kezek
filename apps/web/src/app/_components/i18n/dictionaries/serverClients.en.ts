import type { serverClientsRu } from './serverClients.ru';

// English server messages of the client card; see serverClients.ru.ts.
export const serverClientsEn: Record<keyof typeof serverClientsRu, string> = {
    'server.clients.invalid': 'Check the search or the selected client.',
    'server.clients.unauthorized': 'Sign in to open clients.',
    'server.clients.forbidden': 'You have no access to this client.',
    'server.clients.notFound': 'Client not found.',
    'server.clients.failed': 'Could not load clients. Please try again.',
};
