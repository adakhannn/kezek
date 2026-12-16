import type { serverTelegramAssistantRu } from './serverTelegramAssistant.ru';

// English messages of «Запись через Telegram»; see serverTelegramAssistant.ru.ts.
export const serverTelegramAssistantEn: Record<keyof typeof serverTelegramAssistantRu, string> = {
    'server.telegramAssistant.welcome': 'Hello! This is booking at «{salon}» through Kezek. Tell me which service you need and when suits you, and I will find a free time.\n\nAnother business: /book. Stop my replies: /stop.',
    'server.telegramAssistant.intro': 'Hello! This is the Kezek bot. You can book a service here: choose a business and I will find a free time.',
    'server.telegramAssistant.help': 'I help you book a service and send Kezek notifications.\n\n/book: choose a business\n/start: start booking\n/stop: stop replying to messages\n\nTo sign in to Kezek with Telegram, open the sign-in page on the website or in the app and follow the link there.',
    'server.telegramAssistant.noBusinesses': 'No business takes bookings in Telegram right now. Book on the page of the business in Kezek.',
    'server.telegramAssistant.resume': 'It has been a while. Would you like to book at «{salon}» or somewhere else?',
    'server.telegramAssistant.button.resume': 'Continue: {salon}',
    'server.telegramAssistant.button.other': 'Somewhere else',
    'server.telegramAssistant.textOnly': 'I can read only text. Tell me which service you need and when suits you.',
    'server.telegramAssistant.contact.ask': 'To book you in, the business needs your phone number. Press «Share my number» below and I will finish the booking right away. Only this business gets your number.\n\nIf you have a Kezek account, you do not have to share the number: connect Telegram in your Kezek profile and write to me again.',
    'server.telegramAssistant.contact.foreign': 'I need your own number. Press «Share my number» below: another person\'s contact or a typed number will not work.',
    'server.telegramAssistant.contact.notNeeded': 'Thank you, the number is not needed right now and I did not keep it. Tell me which service you need and when suits you.',
    'server.telegramAssistant.contact.linked': 'Your Telegram is now connected to your Kezek account, so no number is needed. Tell me again which time you want and I will suggest the booking anew.',
    'server.telegramAssistant.button.shareContact': 'Share my number',
    'server.telegramAssistant.otherSalon': 'To book somewhere else, open the page of that business in Kezek and press «Book via Telegram».',
    'server.telegramAssistant.choose.notFound': 'I did not find it among the businesses that take bookings in Telegram. Check the name or press /book to see the list again.',
    'server.telegramAssistant.choose.none': 'No other business takes bookings in Telegram yet.',
    'server.telegramAssistant.choose.unavailable': 'This business does not take bookings in Telegram right now. Choose another one: /book.',
    'server.telegramAssistant.codeUnknown': 'This business does not take bookings in Telegram right now. Book on its page in Kezek or choose another one: /book.',
    'server.telegramAssistant.stopped': 'All right, I will not reply to messages any more. To book here again, press /start.\n\nNotifications about your bookings will keep coming. You can turn them off in your Kezek profile.',
    'server.telegramAssistant.started': 'I am back. To book, press /book.',
    'server.telegramAssistant.off': 'Booking in Telegram is not available right now. Book on the page of the business in Kezek.',
    'server.telegramAssistant.tryAgain': 'I could not process the message. Please send it again in a minute.',
    'server.telegramAssistant.tooFast': 'Too many messages in a row. Wait a minute and press again.',
};
