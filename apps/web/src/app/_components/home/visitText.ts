import { formatStaffName } from '@shared-client/i18n';
import { formatVisitTime } from '@shared-client/visitFormat';

import { addCalendarDays, type HomeVisit } from './homeModel';
import { comingDay } from './nearestTime';

import { shortAddress } from '@/lib/shortAddress';
import { formatDateInTz, getBusinessTimezone } from '@/lib/time';

type Translate = (key: string, fallback?: string) => string;

/** The nearest booking in words, the same on the home page and in «Мои записи» of somebody without an account. */
export function visitText(visit: Extract<HomeVisit, { kind: 'booking' }>, now: Date, t: Translate, locale: 'ru' | 'ky' | 'en') {
    const tz = getBusinessTimezone(visit.tz);
    const today = formatDateInTz(now, tz);
    const day = formatDateInTz(new Date(visit.startAt), tz);
    const when = day === today
        ? t('home.visit.today')
        : day === addCalendarDays(today, 1)
            ? t('home.visit.tomorrow')
            : t('home.visit.on').replace('{date}', comingDay(day, locale));
    const master = formatStaffName(visit.master, locale);
    return {
        /** «Вы записаны» only when it is so; until the salon confirms, or while it decides about a closed day, the state of the booking. */
        kind: visit.status === 'confirmed' ? t('home.visit.booked') : t(`booking.status.${visit.status}`),
        when: when.replace('{time}', formatVisitTime(visit.startAt, tz)),
        where: [visit.place, master ? t('home.visit.master').replace('{name}', () => master) : null].filter(Boolean).join(', '),
        address: shortAddress(visit.address),
    };
}
