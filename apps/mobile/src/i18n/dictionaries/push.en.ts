import type { pushRu } from './push.ru';

export const pushEn: Record<keyof typeof pushRu, string> = {
    'push.switch.label': 'Push notifications',
    'push.switch.hint': 'Booking confirmations, cancellations and reminders on this phone. If Telegram is on, they come there.',
    'push.denied.title': 'Notifications are off',
    'push.denied.message': 'Allow notifications for Kelchi in your phone settings.',
    'push.denied.openSettings': 'Open settings',
    'push.offer.button': 'Turn on notifications',
    'push.offer.done': 'Notifications are on',
    'push.unsupported': 'Push notifications work only in the Kelchi app on a phone.',
    'push.tokenUnavailable': "Couldn't turn on push on this device. Check your connection and try again later; Android needs Google Play services.",
    'push.error': "Couldn't change the setting. Check your connection and try again.",
};
