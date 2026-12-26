import type { supportRu } from './support.ru';

export const supportEn: Record<keyof typeof supportRu, string> = {
    'support.title': 'Support',
    'support.caption': 'For any question about Kelchi, write to us by e-mail or on WhatsApp.',
    'support.email': 'E-mail',
    'support.whatsapp': 'WhatsApp',
    'support.emailHint': 'Opens your mail app',
    'support.whatsappHint': 'Opens WhatsApp',
    'support.openError': 'Could not open the app. Write to {contact}.',
};
