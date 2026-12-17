'use client';

import { formatVisitTime } from '@shared-client/visitFormat';
import { useCallback, useEffect, useRef, useState } from 'react';

import { deskPost, isUnknown, plainFetch } from './deskApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { DeskPerson } from '@/lib/reception/screenTypes';

const LENGTH = 4;
/** `missed`: wrong PINs of this person since they opened the desk the last time. */
export type Opened = { unlock: string; name: string | null; missed: number };
const needsPin = ({ pin }: DeskPerson) => pin === 'none' || pin === 'renew' || pin === 'closed';

/**
 * Who it is and their PIN. The digits are buttons and keys, not a field: a browser would offer to keep the PIN of a field, and show it to the next
 * person.
 */
export function PinDialog({ people, timeZone, onClose, onOpen }: {
    people: DeskPerson[]; timeZone: string; onClose: () => void; onOpen: (open: Opened) => void;
}) {
    const { t } = useLanguage();
    const [person, setPerson] = useState<DeskPerson | null>(null);
    const [digits, setDigits] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const typed = useRef('');
    const sending = useRef(false);
    const type = useCallback((value: string) => { typed.current = value; setDigits(value); }, []);

    const submit = useCallback(async (userId: string, pin: string) => {
        if (sending.current) return;
        // Surely not sent, so surely not counted: the browser has no network at all.
        if (!navigator.onLine) { type(''); return setError(t('reception.pin.offline')); }
        sending.current = true;
        setBusy(true);
        setError(null);
        const answer = await deskPost<Opened>(plainFetch, '/unlock', { user_id: userId, pin });
        sending.current = false;
        setBusy(false);
        type('');
        if (answer.ok) return onOpen(answer.data);
        // The attempt is counted before the PIN is compared, so a lost answer may have cost one. A screen it opened closes by itself in 3 minutes.
        if (isUnknown(answer)) return setError(t('reception.pin.unknown'));
        const until = answer.details?.until;
        setError(until ? t('reception.pin.until').replace('{time}', formatVisitTime(until, timeZone)) : answer.message ?? t('reception.noConnection'));
    }, [onOpen, t, timeZone, type]);

    const press = useCallback((digit: string) => {
        if (!person || sending.current) return;
        type(typed.current + digit);
        if (typed.current.length === LENGTH) void submit(person.user_id, typed.current);
    }, [person, submit, type]);
    const erase = useCallback(() => { if (!sending.current) type(typed.current.slice(0, -1)); }, [type]);
    useEffect(() => {
        if (!person) return undefined;
        const key = (event: KeyboardEvent) => {
            if (/^\d$/.test(event.key)) press(event.key);
            else if (event.key === 'Backspace') erase();
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [person, press, erase]);

    const pad = 'min-h-14 rounded-[var(--radius-control)] border border-[var(--border-default)] text-xl font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60';
    return (
        <Dialog open onClose={onClose} dismissible={!busy} size="sm" title={person ? person.name ?? t('administrators.noName') : t('reception.pin.who')} description={person ? t('reception.pin.hint') : undefined}>
            {!person ? (
                <ul className="grid gap-2" data-testid="reception-people">
                    {people.map((one) => (
                        <li key={one.user_id}>
                            <Button type="button" size="lg" variant="outline" fullWidth disabled={needsPin(one)} onClick={() => { setError(null); setPerson(one); }}>
                                <span className="min-w-0 break-words">{one.name ?? t('administrators.noName')}{one.pin === 'ready' ? '' : ` · ${t(`reception.pinState.${one.pin}`)}`}</span>
                            </Button>
                        </li>
                    ))}
                    {people.some(needsPin) ? <li className="text-sm text-[var(--text-secondary)]">{t('reception.pin.where')}</li> : null}
                </ul>
            ) : (
                <div className="space-y-4" data-testid="reception-pin">
                    <p role="status" aria-label={t('reception.pin.entered').replace('{count}', String(digits.length))} className="flex justify-center gap-4 py-2">
                        {Array.from({ length: LENGTH }, (_, index) => (
                            <span key={index} aria-hidden className={`h-4 w-4 rounded-full border border-[var(--text-primary)] ${index < digits.length ? 'bg-[var(--text-primary)]' : ''}`} />
                        ))}
                    </p>
                    {error ? <AlertBanner variant="danger" message={error} /> : busy ? <p className="text-center text-sm text-[var(--text-secondary)]">{t('reception.pin.checking')}</p> : null}
                    <div className="grid grid-cols-3 gap-2">
                        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => <button key={digit} type="button" className={pad} disabled={busy} onClick={() => press(digit)}>{digit}</button>)}
                        <button type="button" className={`${pad} text-sm!`} disabled={busy} onClick={() => { setPerson(null); type(''); setError(null); }}>{t('reception.pin.other')}</button>
                        <button type="button" className={pad} disabled={busy} onClick={() => press('0')}>0</button>
                        <button type="button" className={pad} disabled={busy} aria-label={t('reception.pin.erase')} onClick={erase}>⌫</button>
                    </div>
                </div>
            )}
        </Dialog>
    );
}
