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
    'server.clients.mergeForbidden': 'Only the owner can merge cards.',
    'server.clients.mergeInvalid': 'These cards cannot be merged.',
    'server.clients.mergeFailed': 'Could not merge the cards. Please try again.',
    'server.clients.unmergeFailed': 'Could not unmerge the cards. Please try again.',
    'server.clients.deleteNotGuest': 'The data of a client with an account is deleted together with the account.',
    'server.clients.deleteHasUpcoming': 'The client has upcoming bookings. Cancel them first, then delete the data.',
    'server.clients.deleteConfirmMismatch': 'The last 4 digits of the number do not match.',
    'server.clients.deleteFailed': 'Could not delete the client\'s data. Please try again.',
    'server.clients.lookupFailed': 'The search failed. Please try again.',
    'server.clients.importInvalid': 'Check the file: it needs 1 to 3000 rows with phones.',
    'server.clients.importLimit': '20,000 clients are already loaded from files; no more can be added.',
    'server.clients.importFailed': 'Could not load the clients from the file. Please try again.',
};
