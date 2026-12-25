'use client';

import { normalizePhoneE164 } from '@shared-client/validation';
import { useId, useState } from 'react';

import { ClientCardDialog } from './ClientCardDialog';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { buttonStyles } from '@/components/ui/Button';
import { clientKeyForBooking } from '@/lib/clientCard/clientCardTypes';

type Props = {
    /** A booking's client (client_id) or guest phone; a sold package passes its client_id. */
    clientId?: string | null;
    clientPhone?: string | null;
    /** For the accessible name: «Открыть карточку клиента: {name}». */
    clientName?: string | null;
    className?: string;
    /** Outside the business dashboard (the master's cabinet, the booking page): the booking's business. */
    bizId?: string | null;
    /** Opened from a booking: a new note is linked to it («к визиту», step 2). */
    booking?: { id: string; startAt: string } | null;
    /** A full-width button (the visit page) instead of a line of text in a list row. */
    asButton?: boolean;
};

/**
 * «Карточка клиента» from a booking or a sold package (client card step 1), and from a master's own booking (step 2). A guest without a usable phone has no
 * card: the button is disabled with «Нет телефона — карточку не собрать». The key stays in memory.
 */
export function ClientCardLauncher({ clientId, clientPhone, clientName, className, bizId: bizIdProp, booking = null, asButton = false }: Props) {
    const { t } = useLanguage();
    const dashboardBizId = useDashboardBizId();
    const bizId = bizIdProp ?? dashboardBizId;
    const [openKey, setOpenKey] = useState<string | null>(null);
    const hintId = useId();
    if (!bizId) return null;
    const key = clientKeyForBooking({ client_id: clientId, client_phone: clientPhone }, normalizePhoneE164);
    const label = t('clients.card.open', 'Карточка клиента');

    if (!key) {
        return (
            <span className={className}>
                <button type="button" disabled aria-describedby={hintId} className="type-caption cursor-not-allowed text-[var(--text-muted)]">
                    {label}
                </button>
                <span id={hintId} className="type-caption block text-[var(--text-muted)]">{t('clients.card.noPhone', 'Нет телефона — карточку не собрать')}</span>
            </span>
        );
    }

    return (
        <span className={className}>
            <button
                type="button"
                onClick={() => setOpenKey(key)}
                aria-label={clientName ? t('clients.card.openFor', 'Открыть карточку клиента: {name}').replace('{name}', clientName) : label}
                className={asButton ? buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true }) : 'type-caption font-medium text-[var(--accent-primary)] hover:underline'}
            >
                {label}
            </button>
            {openKey ? <ClientCardDialog bizId={bizId} clientKey={openKey} linkBooking={booking} onClose={() => setOpenKey(null)} /> : null}
        </span>
    );
}
