'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { TelegramIcon } from '@/components/auth/AuthBrandIcons';
import { buttonStyles } from '@/components/ui/buttonStyles';

/**
 * «Напоминания в Telegram» on a guest's receipt (audit P10a): opens the Kezek bot with a one-time link; from then on
 * the confirmation, the reminders and a cancellation come to that chat. Guests get no other message today.
 */
export function GuestTelegramReminders({ bookingId }: { bookingId: string }) {
    const { t } = useLanguage();
    const [state, setState] = useState<'idle' | 'busy' | 'opened' | 'failed'>('idle');

    async function open() {
        if (state === 'busy') return;
        // A window opened in the click itself is not blocked; the link goes into it when it arrives.
        const tab = window.open('', '_blank');
        if (tab) tab.opener = null;
        setState('busy');
        try {
            const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/telegram-reminders`, { method: 'POST' });
            const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { url?: string } } | null;
            const url = payload?.ok ? payload.data?.url : null;
            if (!url) throw new Error('no link');
            if (tab) tab.location.href = url;
            else window.location.href = url;
            setState('opened');
        } catch {
            tab?.close();
            setState('failed');
        }
    }

    return (
        <section className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-4" data-testid="guest-telegram">
            <p className="text-[15px] text-[var(--text-primary)]">{t('booking.guestTelegram.text')}</p>
            <button type="button" onClick={() => void open()} disabled={state === 'busy'} aria-busy={state === 'busy' || undefined}
                className={buttonStyles({ variant: 'secondary', size: 'lg', fullWidth: true, className: 'gap-2' })}>
                <TelegramIcon />
                {t('booking.guestTelegram.button')}
            </button>
            {state === 'opened' ? <p role="status" className="kz-type-caption text-[var(--text-secondary)]">{t('booking.guestTelegram.opened')}</p> : null}
            {state === 'failed' ? <p role="alert" className="kz-type-caption text-[var(--status-danger)]">{t('booking.guestTelegram.failed')}</p> : null}
        </section>
    );
}
