'use client';

import { correctionNotes, parseVisitAmount, type CorrectionNote } from '@shared-client/bookingCorrection';
import type { BookingCorrectionResultDto, VisitPaymentMethod } from '@shared-client/types';
import { formatVisitDate } from '@shared-client/visitFormat';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { postBookingCorrection } from '@/lib/bookingCorrectionClient';
import { formatMoney } from '@/lib/finance/financeFormat';
import { logWarn } from '@/lib/log';

type CorrectStatusDialogProps = {
    bookingId: string;
    /** What the status becomes. */
    to: 'paid' | 'no_show';
    onClose: () => void;
    onCorrected: () => void;
};

const PAYMENTS: VisitPaymentMethod[] = ['cash', 'card', 'transfer'];
/** A typed price is counted once the owner pauses. */
const TYPING_PAUSE_MS = 400;
/** Somebody changed the shift, or the promotion of the visit, meanwhile: the new sums are read and confirmed again. */
const READ_AGAIN = ['shift_changed', 'amount_required'];

/**
 * The owner corrects «Выполнено» to «Не пришёл» or back within a day (docs/FINANCE_RULES.md). The window first asks the server what
 * would change and shows it: the shift before and after, the package or the promotion. With the shift of the day closed the price of
 * a visit that enters it is asked here, unless a correction took it out before: then it returns as it was. Mount it to open it.
 */
export function CorrectStatusDialog({ bookingId, to, onClose, onCorrected }: CorrectStatusDialogProps) {
    const { t, locale } = useLanguage();
    const attended = to === 'paid';
    /** Null until the owner types: the price the visit had is counted then, or the price list. */
    const [typed, setTyped] = useState<string | null>(null);
    const [chosen, setChosen] = useState<VisitPaymentMethod | null>(null);
    const [round, setRound] = useState(0);
    const [seen, setSeen] = useState<{ key: string; data: BookingCorrectionResultDto } | null>(null);
    const [failed, setFailed] = useState<{ key: string; message: string | null; retry: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const price = typed === null ? null : parseVisitAmount(typed);
    const unreadable = typed !== null && price === null;
    // What the numbers on the screen must belong to: the price as it is typed now, and the shift as last read.
    const key = `${round}/${typed === null ? 'list' : price}`;

    useEffect(() => {
        if (unreadable) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            postBookingCorrection(bookingId, { attended, ...(price === null ? {} : { amount: price }) }, controller.signal)
                .then((outcome) => {
                    if (outcome.ok) setSeen({ key, data: outcome.data });
                    else setFailed({ key, message: outcome.message, retry: outcome.retry });
                })
                .catch((reason: unknown) => {
                    if (controller.signal.aborted) return;
                    logWarn('CorrectStatusDialog', 'Failed to ask what would change', reason);
                    setFailed({ key, message: null, retry: true });
                });
        }, price === null ? 0 : TYPING_PAUSE_MS);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [bookingId, attended, price, unreadable, key]);

    const data = seen?.data ?? null;
    const failure = failed?.key === key ? failed : null;
    const shift = data?.shift ?? null;
    const sum = data?.sum ?? null;
    // Nothing says the price of this visit: nothing to count until one is typed.
    const priceMissing = !!sum && typed === null && sum.base <= 0;
    const payment = chosen ?? PAYMENTS.find((one) => one === data?.line?.payment_method) ?? 'cash';
    const counted = !!data && !priceMissing && !unreadable;
    const ready = counted && seen?.key === key;
    const money = (value: number) => formatMoney(value, locale, t);
    const say = (note: CorrectionNote) => t(`booking.correct.note.${note.kind}`)
        .replace('{amount}', () => 'amount' in note ? money(note.amount) : '').replace('{name}', () => 'name' in note ? note.name : '');

    const submit = async () => {
        if (!ready || busy || !data) return;
        setBusy(true);
        setError(null);
        try {
            const outcome = await postBookingCorrection(bookingId, {
                attended, apply: true, ...(shift ? { revision: shift.revision } : {}), ...(sum ? { amount: sum.base, payment_method: payment } : {}),
            });
            if (outcome.ok) return onCorrected();
            setError(outcome.message ?? t('booking.correct.error'));
            if (READ_AGAIN.includes(outcome.error)) setRound((value) => value + 1);
        } catch (cause) {
            // Sent again, it either corrects or finds the status corrected already.
            logWarn('CorrectStatusDialog', 'Correction request failed', cause);
            setError(t('booking.correct.error'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open
            onClose={() => { if (!busy) onClose(); }}
            dismissible={!busy}
            size="sm"
            variant="sheet"
            title={t(attended ? 'booking.correct.titlePaid' : 'booking.correct.titleNoShow')}
            description={t('booking.correct.hint')}
            footer={
                <div className="grid grid-cols-2 gap-3">
                    <Button type="button" variant="outline" size="lg" fullWidth onClick={onClose} disabled={busy}>{t('booking.correct.keep')}</Button>
                    <Button type="button" variant="primary" size="lg" fullWidth onClick={() => void submit()} disabled={!ready || busy} isLoading={busy} data-testid="correct-confirm">
                        {t('booking.correct.submit')}
                    </Button>
                </div>
            }
        >
            <div className="space-y-5" data-testid="correct-sheet">
                {sum ? (
                    <section className="space-y-4">
                        <Input
                            label={t('booking.correct.amount')}
                            helperText={t('booking.correct.amountHint')}
                            error={unreadable && typed.trim() ? t('booking.correct.amountInvalid') : undefined}
                            inputMode="decimal"
                            autoComplete="off"
                            value={typed ?? (sum.base > 0 ? String(sum.base) : '')}
                            onChange={(event) => { setTyped(event.target.value); setError(null); }}
                            disabled={busy}
                            data-testid="correct-amount"
                        />
                        {data?.line?.payment_method === 'package' ? null : (
                            <div className="space-y-2">
                                <p className="type-caption font-medium text-[var(--text-secondary)]">{t('booking.correct.payment')}</p>
                                <div role="radiogroup" aria-label={t('booking.correct.payment')} className="flex flex-wrap gap-2">
                                    {PAYMENTS.map((one) => (
                                        <button
                                            key={one}
                                            type="button"
                                            role="radio"
                                            aria-checked={one === payment}
                                            disabled={busy}
                                            onClick={() => setChosen(one)}
                                            className={`min-h-11 rounded-[var(--radius-chip)] border px-4 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${one === payment ? 'border-transparent bg-[var(--ink-fill)] text-[var(--on-selected)]' : 'border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--surface-raised)]'}`}
                                        >
                                            {t(`booking.correct.pay.${one}`)}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </section>
                ) : null}
                {counted ? (
                    <div className={`space-y-4 transition-opacity ${ready ? '' : 'opacity-50'}`} aria-live="polite" aria-busy={!ready} data-testid="correct-changes">
                        <ul className="space-y-1 text-[15px] text-[var(--text-primary)]">
                            {correctionNotes(data, locale).map((note) => <li key={note.kind} className="break-words">{say(note)}</li>)}
                        </ul>
                        {shift?.before && shift.after ? (
                            <section className="space-y-2">
                                <h4 className="kz-type-headline text-[var(--text-primary)]">
                                    {t(shift.status === 'closed' ? 'booking.correct.shiftClosed' : 'booking.correct.shiftOpen')
                                        .replace('{day}', formatVisitDate(`${shift.day}T12:00:00Z`, locale, 'UTC'))}
                                </h4>
                                <dl className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]" data-testid="correct-shift">
                                    {(['total', 'master', 'salon'] as const).map((part) => {
                                        const [before, after] = [shift.before?.[part] ?? 0, shift.after?.[part] ?? 0];
                                        return (
                                            <div key={part} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3">
                                                <dt className="text-sm text-[var(--text-secondary)]">{t(`booking.correct.${part}`)}</dt>
                                                <dd className="kz-tabular text-[15px] text-[var(--text-primary)]">
                                                    {before === after ? money(after) : <>{money(before)} → <span className="font-semibold">{money(after)}</span></>}
                                                </dd>
                                            </div>
                                        );
                                    })}
                                </dl>
                                {shift.status === 'closed' ? <p className="text-sm text-[var(--text-secondary)]">{t('booking.correct.settle')}</p> : null}
                            </section>
                        ) : null}
                    </div>
                ) : null}
                {failure ? (
                    <div className="flex flex-wrap items-center gap-3" data-testid="correct-load-error">
                        <p role="alert" className="kz-type-body text-[var(--status-danger)]">{failure.message ?? t('booking.correct.loadError')}</p>
                        {failure.retry ? <Button type="button" size="md" variant="outline" onClick={() => setRound((value) => value + 1)}>{t('booking.move.retry')}</Button> : null}
                    </div>
                ) : data ? null : (
                    <div role="status" aria-label={t('booking.correct.loading')} className="space-y-2">
                        <Skeleton className="h-5 w-2/3" />
                        <Skeleton className="h-28 rounded-[var(--radius-card)]" />
                    </div>
                )}
                {error ? <p role="alert" className="kz-type-body text-[var(--status-danger)]">{error}</p> : null}
            </div>
        </Dialog>
    );
}
