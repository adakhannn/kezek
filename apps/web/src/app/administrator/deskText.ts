import type { DeskService } from '@/lib/administrator/desk';
import { getServiceName } from '@/lib/i18nHelpers';

type Translate = (key: string, fallback?: string) => string;

const STATUS: Readonly<Record<string, string>> = { hold: 'hold', confirmed: 'confirmed', paid: 'paid', cancelled: 'cancelled', no_show: 'noShow' };

/** The same status names as everywhere else in the product. */
export function deskStatusLabel(status: string, t: Translate): string {
    return STATUS[status] ? t(`booking.status.${STATUS[status]}`) : status;
}

export function deskServices(services: DeskService[], locale: 'ru' | 'ky' | 'en'): string {
    return services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
}
