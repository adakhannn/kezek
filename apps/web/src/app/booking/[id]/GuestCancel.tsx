'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { logError } from '@/lib/log';

/**
 * A person who booked without an account cancels the booking here (W-024). The link may have been sent to somebody else, so the last four
 * digits of the phone are asked; the server compares them, this page does not know the phone.
 */
export function GuestCancel({ bookingId }: { bookingId: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [digits, setDigits] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        if (digits.length !== 4) {
            setError(t('booking.guestCancel.digits'));
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/guest-cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone_end: digits }),
            });
            const payload = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (!response.ok || !payload?.ok) {
                setError(payload?.message || t('booking.visit.cancelError'));
                return;
            }
            setOpen(false);
            router.refresh();
        } catch (cause) {
            logError('GuestCancel', 'cancel failed', cause);
            setError(t('booking.visit.cancelError'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <button
                type="button"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-control)] px-4 text-[15px] font-medium text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => { setDigits(''); setError(null); setOpen(true); }}
                data-testid="booking-guest-cancel"
            >
                {t('booking.visit.cancel')}
            </button>
            <Dialog open={open} onClose={() => setOpen(false)} title={t('booking.visit.cancelTitle')} size="sm" dismissible={!busy}>
                <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
                    <p className="text-[15px] leading-5 text-[var(--text-secondary)]">{t('booking.guestCancel.text')}</p>
                    <Input
                        label={t('booking.guestCancel.label')}
                        value={digits}
                        onChange={(event) => setDigits(event.target.value.replace(/\D/g, '').slice(0, 4))}
                        inputMode="numeric"
                        autoComplete="off"
                        error={error ?? undefined}
                        data-testid="guest-cancel-digits"
                    />
                    <div className="flex flex-col gap-2">
                        <Button type="submit" variant="danger" size="lg" className="w-full" isLoading={busy} data-testid="guest-cancel-submit">{t('booking.visit.cancel')}</Button>
                        <Button type="button" variant="ghost" size="lg" className="w-full" disabled={busy} onClick={() => setOpen(false)}>{t('booking.visit.cancelKeep')}</Button>
                    </div>
                </form>
            </Dialog>
        </>
    );
}
