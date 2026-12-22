/**
 * BookingCard - карточка бронирования для операторских экранов
 * 
 * Использует единые токены для стилей и цветов статусов
 */

'use client';

import { clsx } from 'clsx';
import { formatInTimeZone } from 'date-fns-tz';

import { bookingStatusColors, BookingStatus } from './tokens';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';


interface BookingCardProps {
    id: string;
    startISO: string;
    endISO: string;
    status: BookingStatus;
    timezone: string;
    href?: string;
    /** Пользовательская подсказка при наведении (например, состав услуг); по умолчанию показываем номер брони */
    title?: string;
    className?: string;
    onClick?: () => void;
}

export function BookingCard({
    id,
    startISO,
    endISO,
    status,
    timezone,
    href,
    title,
    className,
    onClick,
}: BookingCardProps) {
    const { t } = useLanguage();
    const start = new Date(startISO);
    const end = new Date(endISO);
    const label = `${formatInTimeZone(start, timezone, 'HH:mm')}–${formatInTimeZone(end, timezone, 'HH:mm')}`;
    
    const statusStyles = bookingStatusColors[status];
    const baseStyles = clsx(
        'inline-flex min-h-11 items-center md:inline-block md:min-h-0 text-xs px-2 py-1 border rounded-lg font-medium',
        statusStyles.bg,
        statusStyles.text,
        statusStyles.border,
        'hover:opacity-90 transition-opacity',
        className
    );

    const openBooking = t('bookings.calendar.openBooking', 'Открыть бронь');
    const computedTitle = title ?? `${openBooking} #${id.slice(0, 8)}`;

    if (href) {
        return (
            <Link href={href} onClick={onClick} className={baseStyles} title={computedTitle}>
                {label}
            </Link>
        );
    }

    if (onClick) {
        return (
            <button type="button" onClick={onClick} className={baseStyles} title={computedTitle}>
                {label}
            </button>
        );
    }

    return (
        <span className={baseStyles} title={computedTitle}>
            {label}
        </span>
    );
}
