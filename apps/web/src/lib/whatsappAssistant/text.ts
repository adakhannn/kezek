import { clip } from '@/lib/bookingChat/text';

/** Text of «Запись через WhatsApp»: the shared rules of the booking chats, WhatsApp's formatting and its link. */
export * from '@/lib/bookingChat/text';

/**
 * The model writes the chat's markdown subset (short paragraphs, '- ' lists, **bold**): WhatsApp bolds with single
 * asterisks and has no headings. Cut to the WhatsApp limit on a line or word boundary.
 */
export function toWhatsAppText(markdown: string, max: number): string {
    const text = markdown
        .replace(/\r\n/g, '\n')
        .replace(/\*\*(.+?)\*\*/g, '*$1*')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return clip(text, max);
}

/** The salon's WhatsApp link: wa.me/<number>?text=<prefilled text with the code>. */
export function whatsAppSalonLink(number: string, prefilled: string): string {
    return `https://wa.me/${number}?text=${encodeURIComponent(prefilled)}`;
}
