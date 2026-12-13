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
};
