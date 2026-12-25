'use client';

import { formatStaffName, getServiceName } from '@shared-client/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DeskBar, useNow } from './DeskBar';
import { deskGet, deskPost, isUnknown, openScreen, requestIds, type DeskAnswer } from './deskApi';
import type { Door, DoorLeft } from './door';
import { useDeskPoll } from './useDeskPoll';
import { useIdleClose } from './useTablet';
import { canAdd, chosenRow, firstServices, masterRows } from './visitModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';
import { durationText } from '@/app/b/[slug]/flow/timeStepModel';
import { formatServicePrice } from '@/app/b/[slug]/salon/ServicePicker';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ServiceToggleRow } from '@/components/ui/ServiceToggleRow';
import type { DeskVisit, DoorOpening, VisitPlace } from '@/lib/reception/doorTypes';
import type { DeskReady } from '@/lib/reception/screenTypes';
import { delayText, fill, MAX_QUEUE_SERVICES, optionLine, parseQueuePreview, refusalText, suggestsBooking } from '@/lib/walkInQueue/clientQueueModel';

const PREVIEW_MS = 30_000;
/** A lost answer is asked for again by itself before the person is told: the same request takes one place only. */
const TRIES = 3;

/**
 * The tablet under the name of a client: the services, the master, «Встать в очередь» (docs/RECEPTION_DESK.md). It closes a minute after the last touch, and
 * everything chosen goes with it.
 */
export function ClientScreen({ opened: { id, name }, desk, door }: { opened: DoorOpening; desk: DeskReady; door: Door }) {
    const { t, locale } = useLanguage();
    const { request, lock } = useMemo(() => openScreen('client', id, () => door.leave(id, { closed: 'client' })), [door, id]);
    const close = useCallback((left: DoorLeft | null) => {
        lock();
        door.leave(id, left);
    }, [door, id, lock]);
    const joining = useRef(false);
    const left = useIdleClose(useCallback(() => { if (!joining.current) close({ closed: 'client' }); }, [close]));
    useEffect(() => {
        // A page kept by the browser for «Back» is closed too, so it must not stay open on the screen.
        const leave = () => close(null);
        window.addEventListener('pagehide', leave);
        return () => window.removeEventListener('pagehide', leave);
    }, [close]);

    const [attempt, setAttempt] = useState(0);
    const [read, setRead] = useState<DeskAnswer<DeskVisit> | null>(null);
    useEffect(() => {
        const stop = new AbortController();
        void deskGet<DeskVisit>(request, '/visit', stop.signal).then((answer) => { if (!stop.signal.aborted) setRead(answer); });
        return () => stop.abort();
    }, [request, attempt]);

    const take = useCallback(async (form: { staff_id: string | null; service_ids: string[] }, key: string) => {
        joining.current = true;
        door.hold(id);
        const send = () => deskPost<VisitPlace>(request, '/visit/join', form, { 'Idempotency-Key': key });
        let answer = await send();
        for (let tries = 1; tries < TRIES && isUnknown(answer); tries += 1) answer = await send();
        joining.current = false;
        door.hold(null);
        if (answer.ok) door.leave(id, { place: answer.data, locale });
        return answer;
    }, [door, id, locale, request]);

    return (
        <div data-testid="reception-client">
            <DeskBar title={name ?? t('reception.title')} note={`${desk.business_name} · ${desk.branch_name}`} timeZone={desk.time_zone}>
                <LanguageSwitcher />
                <Button type="button" variant="outline" onClick={() => close(null)} data-testid="reception-client-close">{t('reception.close')}</Button>
            </DeskBar>
            <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6">
                {read?.ok ? <Choice name={name} visit={read.data} desk={desk} request={request} take={take} />
                    : read ? (
                        <>
                            <AlertBanner variant="danger" message={read.message ?? t('reception.visit.loadError')} />
                            <Button type="button" size="lg" onClick={() => { setRead(null); setAttempt((count) => count + 1); }}>{t('reception.retry')}</Button>
                        </>
                    ) : <p role="status" className="text-[17px] text-[var(--text-secondary)]">{t('reception.loading')}</p>}
                <p className="text-[15px] text-[var(--text-muted)]">{t('reception.visit.notYou')}</p>
            </div>
            <Dialog
                open={left !== null}
                size="sm"
                title={t('reception.visit.still')}
                description={fill(t('reception.visit.stillHint'), { seconds: left ?? 0 })}
                // Any touch is an answer: useIdleClose hears it by itself.
                onClose={() => undefined}
            >
                <Button type="button" size="lg" fullWidth data-testid="reception-still-here">{t('reception.visit.stay')}</Button>
            </Dialog>
        </div>
    );
}

function Choice({ name, visit, desk, request, take }: {
    name: string | null; visit: DeskVisit; desk: DeskReady; request: typeof fetch;
    take: (form: { staff_id: string | null; service_ids: string[] }, key: string) => Promise<DeskAnswer<VisitPlace>>;
}) {
    const { t, locale } = useLanguage();
    const [services, setServices] = useState(() => firstServices(visit));
    const [step, setStep] = useState<'services' | 'master'>(services.length > 0 ? 'master' : 'services');
    const called = (key: string) => name ? fill(t(`reception.visit.${key}For`), { name }) : t(`reception.visit.${key}`);
    const title = 'text-[28px] font-semibold leading-9 text-[var(--text-primary)]';
    if (visit.services.length === 0) return <AlertBanner variant="warning" message={t('queue.client.noServices')} />;
    if (step === 'services') {
        return (
            <section className="space-y-4" data-testid="reception-services">
                <h2 className={title}>{called('services')}</h2>
                <p className="text-[17px] text-[var(--text-secondary)]">{t('reception.visit.servicesHint')}</p>
                <div className="grid gap-2 md:grid-cols-2">
                    {visit.services.map((service) => {
                        const selected = services.includes(service.id);
                        return (
                            <ServiceToggleRow
                                key={service.id}
                                className="border border-[var(--border-subtle)]"
                                name={getServiceName(service, locale)}
                                duration={durationText(service.duration_min, t)}
                                price={formatServicePrice(service, locale, t)}
                                selected={selected}
                                disabled={!selected && !canAdd(visit, services, service.id)}
                                disabledCaption={services.length >= MAX_QUEUE_SERVICES ? t('reception.visit.enough') : t('business.services.notCombinable')}
                                onToggle={() => setServices((chosen) => chosen.includes(service.id) ? chosen.filter((id) => id !== service.id) : [...chosen, service.id])}
                            />
                        );
                    })}
                </div>
                <div className="sticky bottom-0 bg-[var(--surface-page)] py-3">
                    <Button type="button" size="lg" fullWidth disabled={services.length === 0} onClick={() => setStep('master')} data-testid="reception-next">{t('reception.visit.next')}</Button>
                </div>
            </section>
        );
    }
    return (
        <section className="space-y-5" data-testid="reception-masters">
            <div className="space-y-2">
                <h2 className={title}>{called('master')}</h2>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-[17px] text-[var(--text-secondary)]">{visit.services.filter(({ id }) => services.includes(id)).map((service) => getServiceName(service, locale)).join(', ')}</p>
                    {visit.services.length > 1 ? <Button type="button" variant="outline" onClick={() => setStep('services')} data-testid="reception-change">{t('reception.visit.change')}</Button> : null}
                </div>
            </div>
            <Masters key={services.join()} services={services} visit={visit} desk={desk} request={request} take={take} />
        </section>
    );
}

function Masters({ services, visit, desk, request, take }: {
    services: string[]; visit: DeskVisit; desk: DeskReady; request: typeof fetch;
    take: (form: { staff_id: string | null; service_ids: string[] }, key: string) => Promise<DeskAnswer<VisitPlace>>;
}) {
    const { t, locale } = useLanguage();
    const now = useNow();
    const poll = useDeskPoll<unknown>(request, `/visit/preview?${services.map((id) => `service_id=${id}`).join('&')}`, { every: PREVIEW_MS, always: true });
    const preview = useMemo(() => parseQueuePreview(poll.data), [poll.data]);
    const rows = useMemo(() => preview ? masterRows(preview, visit.masters) : [], [preview, visit.masters]);
    const [touched, setTouched] = useState<string | null | undefined>(undefined);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [requestId] = useState(requestIds);
    const row = chosenRow(rows, touched);
    const delay = row ? delayText(row.option, t) : null;
    const refusal = preview && !rows.some(({ option }) => option.available) ? refusalText(preview.reason, t) : null;

    async function join() {
        if (!row || busy) return;
        setBusy(true);
        setNotice(null);
        const form = { staff_id: row.id, service_ids: services };
        const answer = await take(form, requestId(form));
        // Taken: the tablet shows the place now, and this screen is gone.
        if (answer.ok) return;
        setBusy(false);
        setNotice(isUnknown(answer) ? t('reception.visit.notSent') : answer.message ?? t('queue.client.joinError'));
        void poll.reload();
    }

    if (!preview) {
        return poll.failure ? (
            <>
                <AlertBanner variant="danger" message={poll.failure.message ?? t('queue.client.previewError')} />
                <Button type="button" size="lg" onClick={() => void poll.reload()}>{t('reception.retry')}</Button>
            </>
        ) : <p role="status" className="text-[17px] text-[var(--text-secondary)]">{t('queue.client.previewLoading')}</p>;
    }
    return (
        <>
            {refusal ? <AlertBanner variant="warning" {...(suggestsBooking(preview.reason) ? { title: refusal, message: t('reception.visit.otherTime') } : { message: refusal })} /> : null}
            {rows.length > 0 ? (
                <div role="radiogroup" aria-label={t('queue.client.master')} className="space-y-2">
                    {rows.map(({ id, name, option }) => {
                        const on = row !== null && row.id === id;
                        return (
                            <label
                                key={id ?? 'any'}
                                data-testid="reception-master-option"
                                className={`flex min-h-16 items-center gap-4 rounded-[var(--radius-card)] bg-[var(--surface-card)] px-4 py-3 ${on ? 'shadow-[inset_0_0_0_2px_var(--ink-fill)]' : 'shadow-[inset_0_0_0_1px_var(--border-default)]'} ${option.available ? 'cursor-pointer' : 'opacity-60'}`}
                            >
                                <input type="radio" name="reception-master" className="h-5 w-5 shrink-0" checked={on} disabled={!option.available || busy} onChange={() => { setTouched(id); setNotice(null); }} />
                                <span className="min-w-0">
                                    <span className="block break-words text-[17px] font-semibold text-[var(--text-primary)]">{name === null ? t('queue.add.anyStaff') : formatStaffName(name, locale)}</span>
                                    <span className="block text-[15px] tabular-nums text-[var(--text-secondary)]">{optionLine(option, t, locale, desk.time_zone, now)}</span>
                                </span>
                            </label>
                        );
                    })}
                </div>
            ) : null}
            {delay ? <p className="text-[15px] text-[var(--text-secondary)]">{delay}</p> : null}
            <div aria-live="polite">{notice ? <AlertBanner variant="warning" message={notice} /> : null}</div>
            <div className="sticky bottom-0 bg-[var(--surface-page)] py-3">
                <Button type="button" size="lg" fullWidth isLoading={busy} disabled={!row} onClick={() => void join()} data-testid="reception-join">{t('queue.client.join')}</Button>
            </div>
        </>
    );
}
