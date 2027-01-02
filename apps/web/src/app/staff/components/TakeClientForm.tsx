'use client';

import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';
import { takeLines, type TakeAsks } from '@shared-client/takeClient';
import { useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { ServiceRow } from '@/app/dashboard/bookings/components/bookingsViewTypes';
import type { useWalkInQueue } from '@/app/dashboard/bookings/components/useWalkInQueue';
import { clockTime, serviceName, type QueueCommandAnswer } from '@/app/dashboard/bookings/components/walkInQueueModel';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';

const MAX_SERVICES = 5;

/**
 * «Принять клиента» (docs/WALK_IN_QUEUE.md §17): the service, and a name or a phone if the client gives them; the visit begins at once.
 * When somebody waits, sits in the chair or has booked this time, the master reads it first and decides.
 */
export function TakeClientForm({ services, timezone, busy, take, newRequestId, onBegun, onCallFirst, onClose }: {
    /** What the master performs, the most frequent first. */
    services: Array<Omit<ServiceRow, 'branch_id'>>;
    timezone: string;
    busy: boolean;
    take: ReturnType<typeof useWalkInQueue>['take'];
    newRequestId: () => string;
    onBegun: (answer: QueueCommandAnswer) => void;
    /** «Позвать первого» instead: whoever waits has come earlier. `called`: they were called already, and the visit begins. */
    onCallFirst: (entryId: string, called: boolean) => void;
    onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    const [chosen, setChosen] = useState<string[]>(services.length === 1 ? [services[0].id] : []);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [asks, setAsks] = useState<TakeAsks | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    // A retry of the same form keeps its number; any change makes a new request.
    const requestId = useRef<string | null>(null);
    const touched = () => { requestId.current = null; setAsks(null); setProblem(null); };
    const who = (client: string) => client || t('queue.walkInClient');
    const write = (key: Parameters<typeof t>[0], values: Record<string, string>) =>
        Object.entries(values).reduce((text, [field, value]) => text.replace(`{${field}}`, () => value), t(key));

    async function begin(confirmed: boolean) {
        if (chosen.length === 0) return setProblem(t('queue.add.needServices'));
        if (isPhoneIncomplete(phone)) return setProblem(t('phoneField.invalid'));
        setProblem(null);
        requestId.current ??= newRequestId();
        const answer = await take({
            service_ids: chosen, client_name: name.trim() || null, client_phone: phoneToSend(phone) || null, ...(confirmed ? { confirmed } : {}),
        }, requestId.current);
        if (!answer.ok) return setProblem(answer.message ?? t('queue.take.failed'));
        if (answer.data.asks) return setAsks(answer.data.asks);
        onBegun(answer.data.begun);
    }

    return (
        <Card variant="elevated" padding="lg" data-testid="take-client-form">
            <form noValidate onSubmit={(event) => { event.preventDefault(); void begin(false); }}>
                <h3 className="type-section-title text-[var(--text-primary)]">{t('queue.take.title')}</h3>
                <fieldset className="mt-4">
                    <legend className="type-label text-[var(--text-secondary)]">{t('queue.add.services')}</legend>
                    {services.length === 0 ? <p className="type-caption mt-2 text-[var(--text-muted)]">{t('queue.add.noServicesPerformed')}</p> : (
                        <div className="mt-2 flex max-h-72 flex-wrap gap-2 overflow-y-auto">
                            {services.map((service) => {
                                const on = chosen.includes(service.id);
                                return (
                                    <Button
                                        key={service.id}
                                        type="button"
                                        size="sm"
                                        variant={on ? 'primary' : 'outline'}
                                        aria-pressed={on}
                                        disabled={busy}
                                        onClick={() => {
                                            touched();
                                            setChosen(on ? chosen.filter((id) => id !== service.id) : chosen.length < MAX_SERVICES ? [...chosen, service.id] : chosen);
                                        }}
                                    >
                                        {serviceName(service, locale)} · {t('queue.durationMin').replace('{min}', String(service.duration_min))}
                                    </Button>
                                );
                            })}
                        </div>
                    )}
                </fieldset>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <Input label={t('queue.add.name')} value={name} maxLength={100} autoComplete="off" onChange={(event) => { touched(); setName(event.target.value); }} />
                    <PhoneField label={t('queue.add.phone')} autoComplete="off" value={phone} onChange={(value) => { touched(); setPhone(value); }} />
                </div>
                <p className="type-caption mt-2 text-[var(--text-muted)]">{t('queue.take.contact')}</p>
                <div aria-live="polite" className="empty:hidden mt-4">
                    {problem ? <AlertBanner compact variant="danger" message={problem} /> : null}
                    {asks ? (
                        <div className="space-y-1 rounded-[var(--radius-md)] border border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)] px-3 py-2" data-testid="take-client-asks">
                            {takeLines(asks, who, (iso) => clockTime(iso, timezone)).map(({ key, values }) => <p key={key} className="type-body text-[var(--text-primary)]">{write(key, values)}</p>)}
                        </div>
                    ) : null}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                    {asks?.waiting ? (
                        <Button type="button" disabled={busy} onClick={() => onCallFirst(asks.waiting!.entryId, asks.waiting!.called)} data-testid="take-client-call-first">
                            {write(asks.waiting.called ? 'queue.take.startFirst' : 'queue.take.callFirst', { name: who(asks.waiting.name) })}
                        </Button>
                    ) : null}
                    {asks ? (
                        <Button type="button" variant={asks.waiting ? 'outline' : 'primary'} isLoading={busy} onClick={() => void begin(true)} data-testid="take-client-anyway">{t('queue.take.anyway')}</Button>
                    ) : <Button type="submit" isLoading={busy} disabled={services.length === 0} data-testid="take-client-submit">{t('queue.take.submit')}</Button>}
                    <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t('queue.add.cancel')}</Button>
                </div>
            </form>
        </Card>
    );
}
