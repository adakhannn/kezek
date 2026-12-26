'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { pagesChanged } from '@/lib/pagesChanged';

/** Dismissal keeps the history (bookings, shifts, published schedules); a card is never erased from here. */
export default function DangerActions({ staffId, staffName }: { staffId: string; staffName: string }) {
    const { t } = useLanguage();
    const r = useRouter();
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);

    async function dismiss() {
        setBusy(true);
        setErr(null);
        try {
            const res = await fetch(`/api/staff/${encodeURIComponent(staffId)}/dismiss`, { method: 'POST' });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json.ok) {
                // `error` is a code (conflict); the sentence for the person is `message`.
                setErr(json.message || t('staff.danger.dismiss.failed'));
                return;
            }
            r.push('/dashboard/staff?dismissed=1');
            pagesChanged();
        } catch {
            setErr(t('staff.danger.dismiss.failed'));
        } finally {
            setConfirming(false);
            setBusy(false);
        }
    }

    return (
        <section className="space-y-2 border-t border-[var(--border-subtle)] pt-5">
            {err ? <AlertBanner variant="danger" message={err} /> : null}
            <Button type="button" variant="outline" className="text-[var(--status-danger-text)]!" disabled={busy} onClick={() => setConfirming(true)}>
                {t('staff.danger.dismiss.button')}
            </Button>
            <p className="type-caption text-[var(--text-secondary)]">{t('staff.danger.dismiss.desc')}</p>
            <ConfirmDialog
                open={confirming}
                onClose={() => setConfirming(false)}
                onConfirm={dismiss}
                title={t('staff.danger.dismiss.title')}
                message={t('staff.danger.dismiss.confirm').replace('{name}', () => staffName)}
                confirmLabel={t('staff.actions.dismiss')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
                isLoading={busy}
            />
        </section>
    );
}
