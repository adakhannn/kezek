'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import type { DeskPinPlace } from '@/lib/reception/ownerHttp';

/** «PIN для ресепшена» of the profile (docs/RECEPTION_DESK.md): only for who works at a shared laptop, one PIN for each business. */
export function DeskPinSection({ places }: { places: DeskPinPlace[] }) {
    const { t } = useLanguage();
    if (places.length === 0) return null;
    return (
        <section id="desk-pin" className="space-y-4" aria-labelledby="desk-pin-title" data-testid="desk-pin">
            <div className="space-y-1">
                <h2 id="desk-pin-title" className="kz-type-title text-[var(--text-primary)]">{t('deskPin.title')}</h2>
                <p className="text-[15px] text-[var(--text-secondary)]">{t('deskPin.hint')}</p>
            </div>
            {places.map((place) => <PinForm key={place.biz_id} place={place} />)}
        </section>
    );
}

function PinForm({ place }: { place: DeskPinPlace }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [pin, setPin] = useState('');
    const [again, setAgain] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const digits = (value: string) => value.replace(/\D/g, '').slice(0, 4);

    async function save() {
        setSaved(false);
        if (pin.length !== 4) return setError(t('deskPin.four'));
        if (pin !== again) return setError(t('deskPin.different'));
        setBusy(true);
        setError(null);
        try {
            const response = await fetch('/api/me/desk-pin', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ biz_id: place.biz_id, pin }) });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
            if (response.ok && json?.ok) { setSaved(true); router.refresh(); } else setError(json?.message || t('administrators.failed'));
        } catch {
            setError(t('administrators.failed'));
        } finally {
            setPin('');
            setAgain('');
            setBusy(false);
        }
    }
    // Not a password field of the browser: it would offer to keep the PIN and to fill it in on a computer everybody uses.
    const field = { inputMode: 'numeric' as const, autoComplete: 'off', style: { WebkitTextSecurity: 'disc' } as React.CSSProperties, disabled: busy };
    return (
        <form className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div>
                <h3 className="break-words text-[15px] font-medium text-[var(--text-primary)]">{place.business_name}</h3>
                <p className="break-words text-sm text-[var(--text-secondary)]">{place.branches.join(', ')} · {t(`deskPin.state.${place.pin}`)}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label={t('deskPin.new')} value={pin} {...field} onChange={(event) => setPin(digits(event.target.value))} />
                <Input label={t('deskPin.again')} value={again} {...field} onChange={(event) => setAgain(digits(event.target.value))} />
            </div>
            <p className="text-sm text-[var(--text-secondary)]">{t('deskPin.tip')}</p>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {saved ? <AlertBanner variant="success" message={t('deskPin.saved')} /> : null}
            <Button type="submit" isLoading={busy}>{t(place.pin === 'none' ? 'deskPin.create' : 'deskPin.change')}</Button>
        </form>
    );
}
