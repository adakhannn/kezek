import type { serverClientsRu } from './serverClients.ru';

// English server messages of the client card; see serverClients.ru.ts.
export const serverClientsEn: Record<keyof typeof serverClientsRu, string> = {
    'server.clients.invalid': 'Check the search or the selected client.',
    'server.clients.unauthorized': 'Sign in to open clients.',
    'server.clients.forbidden': 'You have no access to this client.',
    'server.clients.notFound': 'Client not found.',
    'server.clients.failed': 'Could not load clients. Please try again.',
    'server.clients.noteInvalid': 'A note must be 1 to 1000 characters long.',
    'server.clients.noteBadBooking': 'This booking is not this client\'s.',
    'server.clients.noteNotFound': 'Note not found — it may have been deleted.',
    'server.clients.noteForbidden': 'You can only change and delete your own notes.',
    'server.clients.noteConflict': 'The note has changed, refresh it.',
    'server.clients.noteFailed': 'Could not save the note. Please try again.',
    'server.clients.pinnedInvalid': 'Send 1 to 200 bookings.',
};
