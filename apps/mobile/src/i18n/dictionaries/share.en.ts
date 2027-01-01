import type { shareRu } from './share.ru';

export const shareEn: Record<keyof typeof shareRu, string> = {
    'share.open': 'Texts and posters',
    'share.openMaster': 'Link and poster',
    'share.openMaster.text': 'Send it to clients: they will see your services and free time',
    'share.openHint': 'Opens the Kelchi website',
    'share.qr.show': 'Show QR code',
    'share.qr.own': 'Your QR code',
    'share.qr.title': 'QR code for booking',
    'share.qr.alt': 'QR code: {name}',
    'share.qr.hint.own': 'The client points the phone camera and books you.',
    'share.qr.hint.master': 'The client points the phone camera and books this master.',
    'share.openFailed.title': 'Could not open the website',
    'share.openFailed.text': 'Check the internet and try again.',
};
