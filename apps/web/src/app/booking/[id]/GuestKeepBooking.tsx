'use client';

import { useState } from 'react';

import { bookingCalendarPath, UpcomingIcon } from './bookingCalendarLink';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { TelegramIcon } from '@/components/auth/AuthBrandIcons';
import { buttonStyles } from '@/components/ui/buttonStyles';

/**
 * «Сохраните запись» (docs/BUGS.md B-040): a person who booked without an account has nothing but the link to this page.
 * Telegram comes first: the Kelchi bot opens with a one-time link and from then on the confirmation, the reminders and a
 * cancellation come to that chat (audit P10a; guests get no other message). The link itself and a calendar entry follow.
 * Under «Вы записаны» right after the booking, below the details later.
 */
export function GuestKeepBooking({ bookingId, shareTitle }: { bookingId: string; shareTitle: string }) {
    const { t } = useLanguage();
    const [telegram, setTelegram] = useState<'idle' | 'busy' | 'opened' | 'failed'>('idle');
    const [link, setLink] = useState<'idle' | 'copied' | 'failed'>('idle');

    async function openTelegram() {
        if (telegram === 'busy') return;
        // A window opened in the click itself is not blocked; the link goes into it when it arrives.
        const tab = window.open('', '_blank');
        if (tab) tab.opener = null;
        setTelegram('busy');
        try {
            const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/telegram-reminders`, { method: 'POST' });
            const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { url?: string } } | null;
            const url = payload?.ok ? payload.data?.url : null;
            if (!url) throw new Error('no link');
            if (tab) tab.location.href = url;
            else window.location.href = url;
            setTelegram('opened');
        } catch {
            tab?.close();
            setTelegram('failed');
        }
    }

    async function saveLink() {
        // Without ?created=1: the page a person returns to is the booking, not «Вы записаны».
        const url = `${window.location.origin}/booking/${encodeURIComponent(bookingId)}`;
        // The phone's share sheet sends the link to a chat or notes; on a computer a copy is what people expect.
        if (typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches) {
            try {
                await navigator.share({ title: shareTitle, url });
                return;
            } catch (error) {
                // The person closed the share sheet: nothing to do.
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            setLink('copied');
        } catch {
            setLink('failed');
        }
    }

    return (
        <section
            aria-labelledby="guest-keep-title"
            className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-4"
            data-testid="guest-keep"
        >
            <div className="space-y-1">
                <h2 id="guest-keep-title" className="kz-type-title text-[var(--text-primary)]">{t('booking.keep.title')}</h2>
                <p className="text-[15px] leading-5 text-[var(--text-secondary)]">{t('booking.keep.text')}</p>
            </div>
            <div className="space-y-2">
                <button type="button" onClick={() => void openTelegram()} disabled={telegram === 'busy'} aria-busy={telegram === 'busy' || undefined}
                    className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} data-testid="guest-telegram">
                    <TelegramIcon />
                    {t('booking.guestTelegram.button')}
                </button>
                {telegram === 'opened' ? <p role="status" className="kz-type-caption text-[var(--text-secondary)]">{t('booking.guestTelegram.opened')}</p>
                    : telegram === 'failed' ? <p role="alert" className="kz-type-caption text-[var(--status-danger)]">{t('booking.guestTelegram.failed')}</p>
                        : <p className="kz-type-caption text-[var(--text-secondary)]">{t('booking.guestTelegram.text')}</p>}
            </div>
            <div className="space-y-2">
                <button type="button" onClick={() => void saveLink()} className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} data-testid="guest-save-link">
                    <UpcomingIcon name="link" />
                    {t('booking.keep.link')}
                </button>
                {link === 'copied' ? <p role="status" className="kz-type-caption text-[var(--text-secondary)]">{t('booking.keep.linkCopied')}</p> : null}
                {link === 'failed' ? <p role="alert" className="kz-type-caption text-[var(--status-danger)]">{t('booking.keep.linkFailed')}</p> : null}
                <a href={bookingCalendarPath(bookingId)} className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} data-testid="booking-calendar">
                    <UpcomingIcon name="calendar" />
                    {t('booking.keep.calendar')}
                </a>
            </div>
        </section>
    );
}
