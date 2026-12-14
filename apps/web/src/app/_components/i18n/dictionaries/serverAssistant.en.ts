import type { serverAssistantRu } from './serverAssistant.ru';

// English server messages of the AI assistant; see serverAssistant.ru.ts.
export const serverAssistantEn: Record<keyof typeof serverAssistantRu, string> = {
    'server.assistant.unavailable': 'The assistant is not available yet.',
    'server.assistant.forbidden': 'The assistant is available to the owner, admins and managers of the business.',
    'server.assistant.invalidRequest': 'Could not read the question. Reload the page and ask again.',
    'server.assistant.questionTooLong': 'The question is too long: at most 1000 characters.',
    'server.assistant.rateLimited': 'Too many questions in a row. Please wait a minute.',
    'server.assistant.quotaExhausted': 'Your assistant questions for this month are used up.',
    'server.assistant.quotaUnavailable': 'Could not check the question limit. Please try again later.',
    'server.assistant.stream.failed': 'The assistant could not answer. Please try again — the question was not counted.',
    'server.assistant.stream.interrupted': 'The answer was cut off. Please ask again.',
    'server.assistant.stream.tooBroad': 'The question was too broad: I answered from what I managed to look at. Narrow the period, branch or master.',
    'server.assistant.stream.providerUnavailable': 'The assistant is temporarily unavailable, please try again later.',
    'server.assistant.stream.refused': 'I cannot answer this question. Ask about the bookings, money, clients or load of your business.',
    'server.assistant.draft.notFound': 'The booking draft was not found.',
    'server.assistant.draft.expired': 'The draft is out of date: more than 30 minutes have passed. Ask the assistant to prepare the booking again.',
    'server.assistant.draft.cancelled': 'This draft has already been cancelled.',
    'server.assistant.draft.alreadyConfirmed': 'A booking has already been made from this draft.',
    'server.assistant.draft.busy': 'The booking from this draft is being created. Please wait a moment.',
    'server.assistant.draft.phoneRequired': 'Enter the new client\'s phone.',
    'server.assistant.draft.phoneInvalid': 'Invalid phone number. Example: +996555123456.',
    'server.assistant.draft.nameInvalid': 'Enter the client\'s full name: letters, spaces, hyphen or apostrophe, up to 60 characters.',
    'server.assistant.draft.slotTaken': 'This time is already taken. Ask the assistant for another time.',
    'server.assistant.draft.invalidRequest': 'Could not read the request. Reload the page and try again.',
    'server.assistant.draft.rateLimited': 'Too many actions in a row. Please wait a minute.',
    'server.assistant.draft.unavailable': 'Could not create the booking. Please try again in a minute.',
};
