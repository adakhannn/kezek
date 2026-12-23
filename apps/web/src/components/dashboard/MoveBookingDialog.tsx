'use client';

import { buildCancelReason, type CancelReasonCode } from '@core-domain/booking';
import { bookingMoveNeedsCall } from '@shared-client/bookingHistory';
import type { BookingMoveOptionsDto } from '@shared-client/types';
import { formatInTimeZone } from 'date-fns-tz';
import { useEffect, useMemo, useState } from 'react';

import { CancelReasonFields } from './CancelReasonFields';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { FlowLocale } from '@/app/b/[slug]/flow/bookingFormat';
import { dayHeading, dayStripItems, monthCaption } from '@/app/b/[slug]/flow/timeStepModel';
import { Button } from '@/components/ui/Button';
import { DayStrip } from '@/components/ui/DayStrip';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotGrid, slotPartOfDay, type SlotGridGroup } from '@/components/ui/SlotGrid';
import { loadBookingMoveOptions, postBookingMove, type BookingMoveApi } from '@/lib/bookingMoveClient';
import { rescheduleDays } from '@/lib/bookingRescheduleClient';
import { logWarn } from '@/lib/log';
import { toLabel } from '@/lib/time';

type MoveBookingDialogProps = {
    booking: { id: string; startAt: string; timeZone: string };
    /** Answers this «Не смогу принять»: another master is offered first, the reason is already picked. */
    request?: { id: string; reasonCode: CancelReasonCode | null } | null;
    onClose: () => void;
    onMoved: () => void;
    /** The shared laptop of the reception; it must not change between renders. */
    api?: BookingMoveApi;
};
type Options = { day: string; status: 'loading' } | { day: string; status: 'error'; message: string | null } | { day: string; status: 'ready'; data: BookingMoveOptionsDto };

/**
 * The business moves a client's booking (docs/BOOKING_CANCELLATION.md): the day, the master, the time, the reason. Only
 * masters of the branch who can do the visit and only free times; the branch, the services and the length stay. Mount it
 * to open it, so every opening starts clean. A client whom no message reaches in time is told by the salon first.
 */
export function MoveBookingDialog({ booking, request = null, onClose, onMoved, api }: MoveBookingDialogProps) {
    const { t, locale } = useLanguage();
    const flowLocale: FlowLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    const tz = booking.timeZone;
    const days = useMemo(() => rescheduleDays(tz), [tz]);
    const bookingDay = formatInTimeZone(new Date(booking.startAt), tz, 'yyyy-MM-dd');
    const [day, setDay] = useState(days.includes(bookingDay) ? bookingDay : days[0]);
    const [options, setOptions] = useState<Options>({ day, status: 'loading' });
    const [chosenStaff, setChosenStaff] = useState<string | null>(null);
    const [start, setStart] = useState<string | null>(null);
    const [code, setCode] = useState<CancelReasonCode | null>(request?.reasonCode ?? null);
    const [text, setText] = useState('');
    const [told, setTold] = useState(false);
    const [mustTell, setMustTell] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let gone = false;
        setOptions({ day, status: 'loading' });
        loadBookingMoveOptions(booking.id, day, api)
            .then((answer) => { if (!gone) setOptions('options' in answer ? { day, status: 'ready', data: answer.options } : { day, status: 'error', message: answer.message }); })
            .catch((reason: unknown) => {
                if (gone) return;
                logWarn('MoveBookingDialog', 'Failed to load free times', reason);
                setOptions({ day, status: 'error', message: null });
            });
        return () => { gone = true; };
    }, [booking.id, day, reloadKey, api]);

    const data = options.status === 'ready' && options.day === day ? options.data : null;
    const staff = useMemo(() => data?.staff ?? [], [data]);
    const free = staff.filter((one) => one.starts.length > 0);
    const master = staff.find((one) => one.id === chosenStaff)
        ?? (request ? free.find((one) => !one.current) : undefined) ?? staff.find((one) => one.current) ?? staff[0];
    const starts = useMemo(() => master?.starts ?? [], [master]);
    const picked = start && starts.includes(start) ? start : null;
    const reason = buildCancelReason(code, text);
    const askTold = !!data && (mustTell || bookingMoveNeedsCall(data, picked));
    const phone = data?.client_phone ?? null;

    const groups = useMemo<SlotGridGroup[]>(() => {
        const parts: Record<'morning' | 'afternoon' | 'evening', SlotGridGroup['slots'][number][]> = { morning: [], afternoon: [], evening: [] };
        for (const iso of starts) {
            const at = new Date(iso);
            parts[slotPartOfDay(Number(formatInTimeZone(at, tz, 'H')))].push({ key: iso, label: toLabel(at, tz) });
        }
        return [
            { key: 'morning', label: t('booking.time.morning', 'Утро'), slots: parts.morning },
            { key: 'afternoon', label: t('booking.time.afternoon', 'День'), slots: parts.afternoon },
            { key: 'evening', label: t('booking.time.evening', 'Вечер'), slots: parts.evening },
        ];
    }, [starts, tz, t]);

    const pickDay = (value: string) => { setDay(value); setStart(null); setError(null); };

    const submit = async () => {
        if (!picked || !master || !reason || busy || (askTold && !told)) return;
        const failed = t('booking.move.error', 'Не удалось перенести запись. Попробуйте ещё раз.');
        setBusy(true);
        setError(null);
        try {
            const outcome = await postBookingMove(booking.id, {
                start_at: picked, staff_id: master.id, ...reason,
                ...(request ? { cancel_request_id: request.id } : {}), ...(askTold ? { client_told: true } : {}),
            }, api);
            if (outcome.ok) return onMoved();
            setError(outcome.message ?? (api && outcome.error === 'unknown' ? t('reception.unknown.move') : failed));
            if (outcome.error === 'move_client_unreachable' || outcome.error === 'move_client_soon') setMustTell(true);
            if (outcome.error === 'booking_slot_unavailable') { setStart(null); setReloadKey((key) => key + 1); }
        } catch (cause) {
            logWarn('MoveBookingDialog', 'Move request failed', cause);
            // The key of this move is kept, so the same move sent again is not a second one.
            setError(api ? t('reception.unknown.move') : failed);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open
            onClose={() => { if (!busy) onClose(); }}
            dismissible={!busy}
            size="lg"
            variant="sheet"
            title={t('booking.move.title', 'Перенести запись')}
            description={t('booking.move.hint', 'Клиент сразу получит сообщение: что было, что стало и почему. Он может отказаться. Филиал и услуги останутся прежними.')}
            footer={
                <div className="grid grid-cols-2 gap-3">
                    <Button type="button" variant="outline" size="lg" fullWidth onClick={onClose} disabled={busy}>{t('booking.move.keep', 'Не переносить')}</Button>
                    <Button type="button" variant="primary" size="lg" fullWidth onClick={() => void submit()} disabled={!picked || !reason || busy || (askTold && !told)} isLoading={busy} data-testid="move-confirm">
                        {t('booking.move.submit', 'Перенести')}
                    </Button>
                </div>
            }
        >
            <div className="space-y-6" data-testid="move-sheet">
                <div className="space-y-2">
                    <p className="kz-type-caption text-[var(--text-muted)]">{monthCaption(days, flowLocale)}</p>
                    <DayStrip
                        days={dayStripItems({ dates: days, today: days[0], locale: flowLocale, t, counts: null, isDayOff: () => false, live: null })}
                        selectedKey={day}
                        onSelect={pickDay}
                        ariaLabel={t('booking.time.days', 'Выберите день')}
                        className="-mx-5! px-5! scroll-px-5"
                    />
                </div>
                <section className="space-y-3" aria-labelledby="move-day">
                    <h4 id="move-day" className="kz-type-headline text-[var(--text-primary)]">{dayHeading(day, flowLocale)}</h4>
                    {data ? (
                        <>
                            <div role="radiogroup" aria-label={t('booking.move.master', 'Мастер')} className="flex flex-wrap gap-2">
                                {staff.map((one) => (
                                    <button
                                        key={one.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={one.id === master?.id}
                                        onClick={() => { setChosenStaff(one.id); setError(null); }}
                                        className={`min-h-11 rounded-[var(--radius-chip)] border px-4 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${one.id === master?.id ? 'border-transparent bg-[var(--ink-fill)] text-[var(--on-selected)]' : 'border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--surface-raised)]'}`}
                                        data-testid="move-master"
                                    >
                                        {one.name}{one.current ? <span className="opacity-75"> · {t('booking.move.current', 'сейчас')}</span> : null}
                                    </button>
                                ))}
                            </div>
                            {starts.length > 0 ? (
                                <SlotGrid columns={3} groups={groups} selectedKey={picked} onSelect={(key) => { setStart(key); setError(null); }} />
                            ) : (
                                <p className="kz-type-body text-[var(--text-secondary)]" aria-live="polite" data-testid="move-empty">
                                    {free.length > 0
                                        ? t('booking.move.emptyMaster', 'У этого мастера в этот день нет свободного времени. Выберите другого мастера или день.')
                                        : t('booking.move.empty', 'На этот день свободного времени нет. Выберите другой день.')}
                                </p>
                            )}
                        </>
                    ) : options.status === 'error' ? (
                        <div className="flex flex-wrap items-center gap-3" data-testid="move-load-error">
                            <p className="kz-type-body text-[var(--status-danger)]">{options.message ?? t('booking.move.loadError', 'Не удалось загрузить свободное время.')}</p>
                            <Button type="button" size="md" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>{t('booking.move.retry', 'Повторить')}</Button>
                        </div>
                    ) : (
                        <div role="status" aria-label={t('booking.move.loading', 'Загружаем свободное время...')} className="grid grid-cols-3 gap-1.5">
                            {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-11 rounded-[var(--radius-chip)]" />)}
                        </div>
                    )}
                </section>
                <section className="space-y-2">
                    <h4 className="kz-type-headline text-[var(--text-primary)]">{t('booking.move.reason', 'Почему переносите?')}</h4>
                    <CancelReasonFields label={t('booking.move.reason', 'Почему переносите?')} code={code} text={text} onCode={setCode} onText={setText} disabled={busy} />
                </section>
                {askTold ? (
                    <section className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-default)] p-4" data-testid="move-tell-client">
                        <p className="text-[15px] text-[var(--text-primary)]">
                            {data && !data.client_reachable
                                ? t('booking.move.tellUnreachable', 'Сообщение до клиента не дойдёт. Сначала позвоните или напишите ему сами.')
                                : t('booking.move.tellSoon', 'До визита меньше двух часов, клиент может не увидеть сообщение. Сначала позвоните ему.')}
                        </p>
                        {phone ? (
                            <p className="flex flex-wrap gap-x-5">
                                <a className="inline-flex min-h-11 items-center font-medium text-[var(--accent-text)] hover:underline" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>
                                <a className="inline-flex min-h-11 items-center font-medium text-[var(--accent-text)] hover:underline" href={`https://wa.me/${phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                            </p>
                        ) : null}
                        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-[var(--text-primary)]">
                            <input type="checkbox" checked={told} disabled={busy} onChange={(event) => setTold(event.target.checked)} className="h-5 w-5 shrink-0" />
                            {t('booking.move.told', 'Клиент знает о переносе и согласен')}
                        </label>
                    </section>
                ) : null}
                {error ? <p role="alert" className="kz-type-body text-[var(--status-danger)]">{error}</p> : null}
            </div>
        </Dialog>
    );
}
