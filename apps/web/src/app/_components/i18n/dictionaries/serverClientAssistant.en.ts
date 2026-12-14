import type { serverClientAssistantRu } from './serverClientAssistant.ru';

// English server messages of the client booking chat; see serverClientAssistant.ru.ts.
export const serverClientAssistantEn: Record<keyof typeof serverClientAssistantRu, string> = {
    'server.clientAssistant.unavailable': 'The chat is temporarily unavailable, please book the usual way.',
    'server.clientAssistant.authRequired': 'Sign in to book in the chat.',
    'server.clientAssistant.salonNotFound': 'Salon not found.',
    'server.clientAssistant.invalidRequest': 'The message could not be read. Refresh the page and write again.',
    'server.clientAssistant.messageTooLong': 'The message is too long: at most 500 characters.',
    'server.clientAssistant.rateLimited': 'Too many chat messages. Try again later or book the usual way.',
    'server.clientAssistant.limiterUnavailable': 'The chat message limit could not be checked. Try again later.',
    'server.clientAssistant.stream.failed': 'I could not answer. Please write again.',
    'server.clientAssistant.stream.interrupted': 'The answer was interrupted. Please write again.',
    'server.clientAssistant.stream.tooBroad': 'I could not check everything. Please name the service, the day or the master.',
    'server.clientAssistant.stream.refused': 'I cannot answer that. Ask about the salon\'s services, prices or free time.',
    'server.clientAssistant.draft.notFound': 'This chat booking was not found.',
    'server.clientAssistant.draft.expired': 'The time to confirm has run out. Ask the chat to find a time again.',
    'server.clientAssistant.draft.cancelled': 'This chat booking has already been cancelled.',
    'server.clientAssistant.draft.alreadyConfirmed': 'You are already booked with this card.',
    'server.clientAssistant.draft.busy': 'The booking is being made. Please wait a moment.',
    'server.clientAssistant.draft.slotTaken': 'This time has just been taken. Ask the chat for another one.',
    'server.clientAssistant.draft.rateLimited': 'Too many presses in a row. Please wait a minute.',
    'server.clientAssistant.draft.unavailable': 'The booking could not be made. Try again in a minute.',
    'server.clientAssistant.settings.forbidden': 'Only the business owner can turn on chat booking.',
    'server.clientAssistant.settings.unavailable': 'Chat booking settings could not be loaded. Try again later.',
    'server.clientAssistant.settings.invalid': 'The chat booking setting could not be saved. Refresh the page.',
};
