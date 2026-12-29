'use client';

import { formatStaffName, getServiceName } from '@shared-client/i18n';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useClientPhone } from '../hooks/useClientPhone';
import { chooseTimeHref } from '../salon/salonModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { PhoneField } from '@/components/ui/PhoneField';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import {
    clockTime,
    confirmationLine,
    delayText,
    fill,
    joinBody,
    joinFormKey,
    MAX_QUEUE_SERVICES,
    needsAdministrator,
    optionLine,
    isFreeNow,
    ownBookingText,
    parseQueuePreview,
    previewUrl,
    refusalText,
    suggestsBooking,
    tooFarDetails,
    type QueueOption,
    type QueuePosition,
    type QueuePreview,
} from '@/lib/walkInQueue/clientQueueModel';

export type QueueJoinBranch = { id: string; name: string; address?: string | null; needs_location?: boolean };
export type QueueJoinService = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number; branch_id: string };
export type QueueJoinStaff = { id: string; full_name: string; branch_id: string };

type Notice = { text: string; askAdmin?: boolean; book?: boolean; myQueue?: boolean };

function newRequestId(): string {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}

/** The browser's position, or the reason there is none. */
function readPosition(): Promise<QueuePosition | 'denied' | 'unsupported' | 'unavailable'> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve('unsupported');
    return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
            (position) => resolve({ lat: position.coords.latitude, lon: position.coords.longitude, accuracy_m: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null }),
            (error) => resolve(error.code === 1 ? 'denied' : 'unavailable'),
            { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
        );
    });
}

/**
 * «Встать в очередь» (docs/WALK_IN_QUEUE.md §11): services (1–5) and a master or «Любой мастер», each master
 * with «Свободен сейчас» / «Примерно в 14:40 · перед вами 2 человека» / why not (one preview with any=1), the
 * confirmation line and one button. The position is asked at that moment when the branch checks it; the phone
 * number, when the account has none, as in a booking by time. The client also sees what else to weigh: their own
 * booking later today and the first exact time. A retry of the same form keeps its Idempotency-Key, so a lost
 * answer gives the same ticket.
 */
export function QueueJoinForm({
    slug,
    timezone,
    branches,
    services,
    staff,
    onCancel,
}: {
    slug: string;
    timezone: string | null | undefined;
    branches: QueueJoinBranch[];
    services: QueueJoinService[];
    staff: QueueJoinStaff[];
    onCancel: () => void;
}) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [staffId, setStaffId] = useState<string | null>(null);
    const [preview, setPreview] = useState<QueuePreview | null>(null);
    const [previewFailed, setPreviewFailed] = useState(false);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [joining, setJoining] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    const request = useRef<{ form: string; id: string } | null>(null);
    const clientPhone = useClientPhone(true, t as (key: string, fallback?: string) => string);

    const branch = branches.find((item) => item.id === branchId) ?? branches[0];
    const branchServices = useMemo(() => services.filter((service) => service.branch_id === branch?.id), [services, branch?.id]);
    const masters = useMemo(() => staff.filter((member) => member.branch_id === branch?.id), [staff, branch?.id]);
    const names = useMemo(() => new Map(staff.map((member) => [member.id, formatStaffName(member.full_name, locale)])), [staff, locale]);

    const branchKey = branch?.id ?? null;
    useEffect(() => {
        if (!branchKey || serviceIds.length === 0) {
            setPreview(null);
            return undefined;
        }
        let alive = true;
        const timer = setTimeout(() => {
            setLoadingPreview(true);
            setPreviewFailed(false);
            fetch(previewUrl(branchKey, null, serviceIds), { cache: 'no-store' })
                .then(async (response) => response.json().catch(() => null))
                .then((payload: { ok?: boolean; data?: unknown } | null) => {
                    if (!alive) return;
                    const parsed = payload?.ok ? parseQueuePreview(payload.data) : null;
                    setPreview(parsed);
                    setPreviewFailed(!parsed);
                })
                .catch(() => { if (alive) { setPreview(null); setPreviewFailed(true); } })
                .finally(() => { if (alive) setLoadingPreview(false); });
        }, 300);
        return () => { alive = false; clearTimeout(timer); };
    }, [branchKey, serviceIds]);

    // Masters of the preview (it carries no names) that the visitor can see on this page.
    const options = useMemo(() => (preview?.options ?? []).filter((option) => option.staff_id && names.has(option.staff_id)), [preview, names]);
    const chosen: QueueOption | null = staffId ? options.find((option) => option.staff_id === staffId) ?? null : preview;
    const refusedForAll = preview && !preview.available && options.length === 0;
    const now = Date.now();

    function toggleService(id: string) {
        setNotice(null);
        setServiceIds((current) => current.includes(id) ? current.filter((value) => value !== id)
            : current.length >= MAX_QUEUE_SERVICES ? current : [...current, id]);
    }

    async function join() {
        if (!branch || !chosen?.available) return;
        setNotice(null);
        const phone = clientPhone.read();
        if (phone === null) return;
        const form = { branch_id: branch.id, staff_id: staffId, service_ids: serviceIds };
        let position: QueuePosition | null = null;
        setJoining(true);
        try {
            if (branch.needs_location) {
                const read = await readPosition();
                if (read === 'denied') { setNotice({ text: t('queue.client.location.denied'), askAdmin: true }); return; }
                if (read === 'unsupported') { setNotice({ text: t('queue.client.location.servicesOff'), askAdmin: true }); return; }
                if (read === 'unavailable') { setNotice({ text: t('queue.client.location.unavailable') }); return; }
                position = read;
            }
            const formKey = joinFormKey(form);
            if (request.current?.form !== formKey) request.current = { form: formKey, id: newRequestId() };
            const response = await fetch('/api/queue/join', {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'Idempotency-Key': request.current.id },
                body: JSON.stringify(joinBody(form, position, phone)),
            });
            const payload = await response.json().catch(() => null) as { ok?: boolean; error?: string; message?: string } | null;
            if (response.ok && payload?.ok) {
                request.current = null;
                router.push('/cabinet/queue');
                return;
            }
            const far = tooFarDetails(payload);
            const code = payload?.error ?? null;
            if (code === 'client_phone_required') { clientPhone.ask(); return; }
            setNotice({
                text: far ? fill(t('queue.client.tooFar'), { distance: far.distance, radius: far.radius })
                    : typeof payload?.message === 'string' ? payload.message : t('queue.client.joinError'),
                askAdmin: needsAdministrator(code),
                myQueue: code === 'walk_in_already_queued',
                book: code === 'walk_in_full' || code === 'walk_in_no_time_today' || code === 'walk_in_wait_too_long',
            });
        } catch {
            setNotice({ text: t('queue.client.joinError') });
        } finally {
            setJoining(false);
        }
    }

    const bookHref = branch && serviceIds.length > 0
        ? chooseTimeHref({ slug, branchId: branch.id, serviceIds, staffId, day: null }) : `/b/${slug}#services`;
    const canBook = Boolean((chosen && suggestsBooking(chosen.reason)) || refusedForAll);
    // An exact time is a choice whenever the queue does not take the client at once.
    const exactTime = chosen?.online_start && !isFreeNow(chosen, now) ? clockTime(chosen.online_start, timezone) : null;
    const delay = chosen?.available ? delayText(chosen, t) : null;

    return (
        <div className="mt-5 space-y-5" data-testid="walk-in-queue-form">
            {branches.length > 1 ? (
                <Select
                    containerClassName="max-w-sm"
                    label={t('queue.branch', 'Филиал')}
                    value={branch?.id ?? ''}
                    onChange={(event) => { setBranchId(event.target.value); setServiceIds([]); setStaffId(null); setNotice(null); }}
                >
                    {branches.map((item) => <option key={item.id} value={item.id}>{formatStaffName(item.name, locale)}</option>)}
                </Select>
            ) : null}

            <fieldset>
                <legend className="type-label text-[var(--text-secondary)]">{t('queue.add.services', 'Услуги')}</legend>
                <p className="type-caption text-[var(--text-muted)]">{t('queue.add.servicesHint', 'Выберите от одной до пяти услуг.')}</p>
                {branchServices.length === 0 ? (
                    <p className="type-caption mt-2 text-[var(--text-muted)]">{t('queue.client.noServices')}</p>
                ) : (
                    <div className="mt-2 grid gap-1 sm:grid-cols-2">
                        {branchServices.map((service) => (
                            <label key={service.id} className="flex min-h-[44px] items-center gap-2">
                                <input type="checkbox" className="h-4 w-4" checked={serviceIds.includes(service.id)} onChange={() => toggleService(service.id)} />
                                <span className="type-body">{getServiceName(service, locale)} · {fill(t('queue.durationMin', '{min} мин'), { min: service.duration_min })}</span>
                            </label>
                        ))}
                    </div>
                )}
            </fieldset>

            {serviceIds.length > 0 ? (
                <fieldset aria-busy={loadingPreview}>
                    <legend className="type-label text-[var(--text-secondary)]">{t('queue.client.master')}</legend>
                    {loadingPreview && !preview && !previewFailed ? (
                        <p className="type-caption mt-2 text-[var(--text-muted)]" role="status" data-testid="walk-in-queue-preview-loading">
                            {t('queue.client.previewLoading')}
                        </p>
                    ) : null}
                    {previewFailed ? <AlertBanner variant="danger" compact className="mt-2" message={t('queue.client.previewError')} /> : null}
                    {refusedForAll ? (
                        <AlertBanner variant="warning" compact className="mt-2" message={refusalText(preview.reason, t)} />
                    ) : preview ? (
                        <div className="mt-2 space-y-1" role="radiogroup">
                            {[{ id: null as string | null, name: t('queue.add.anyStaff', 'Любой мастер'), option: preview as QueueOption },
                                ...masters.map((member) => ({ id: member.id as string | null, name: names.get(member.id) ?? '', option: options.find((option) => option.staff_id === member.id) }))]
                                .filter((row): row is { id: string | null; name: string; option: QueueOption } => Boolean(row.option))
                                .map((row) => (
                                    <label key={row.id ?? 'any'} className={`flex min-h-[44px] items-start gap-3 rounded-[var(--radius-md)] border px-3 py-2 ${staffId === row.id ? 'border-[var(--accent-primary)] bg-[var(--surface-emphasis)]' : 'border-[var(--border-subtle)]'}`}>
                                        <input
                                            type="radio"
                                            name="walk-in-master"
                                            className="mt-1 h-4 w-4"
                                            checked={staffId === row.id}
                                            disabled={!row.option.available}
                                            onChange={() => { setStaffId(row.id); setNotice(null); }}
                                        />
                                        <span className="min-w-0">
                                            <span className="type-label block text-[var(--text-primary)]">{row.name}</span>
                                            <span className={`type-caption block ${row.option.available ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'}`}>
                                                {optionLine(row.option, t, locale, timezone, now)}
                                            </span>
                                        </span>
                                    </label>
                                ))}
                        </div>
                    ) : null}
                </fieldset>
            ) : null}

            {chosen && !chosen.available && !refusedForAll ? (
                <p className="type-caption text-[var(--text-muted)]">{refusalText(chosen.reason, t)}</p>
            ) : null}
            {chosen?.available ? (
                <p className="type-body text-[var(--text-primary)]" data-testid="walk-in-queue-confirm">
                    {confirmationLine(chosen, staffId ? names.get(staffId) ?? null : null, t, locale, timezone, now)}
                </p>
            ) : null}
            {delay ? <p className="type-caption text-[var(--text-secondary)]">{delay}</p> : null}
            {chosen?.available && preview?.own_booking ? (
                <AlertBanner variant="info" compact message={ownBookingText({ ...preview.own_booking, staff_name: formatStaffName(preview.own_booking.staff_name, locale) }, t, timezone)} />
            ) : null}
            {exactTime ? (
                <p className="type-caption text-[var(--text-secondary)]" data-testid="walk-in-queue-exact-time">
                    {fill(t('queue.client.exactTime'), { time: exactTime })}
                    {canBook ? null : <>{' '}<Link href={bookHref} className="type-label underline">{t('queue.client.book')}</Link></>}
                </p>
            ) : null}
            {clientPhone.field && chosen?.available ? (
                <div className="max-w-sm">
                    <PhoneField
                        ref={clientPhone.input}
                        label={t('booking.review.phone')}
                        value={clientPhone.field.value}
                        onChange={clientPhone.field.onChange}
                        error={clientPhone.field.error ?? undefined}
                        helperText={t('booking.review.phoneHint')}
                        data-testid="walk-in-queue-phone"
                    />
                </div>
            ) : null}
            {branch?.needs_location && chosen?.available ? (
                <p className="type-caption text-[var(--text-muted)]">{t('queue.client.location.explain')}</p>
            ) : null}

            <div aria-live="polite">
                {notice ? (
                    <AlertBanner
                        variant="warning"
                        message={notice.askAdmin ? `${notice.text} ${t('queue.client.askAdmin')}` : notice.text}
                        action={notice.myQueue ? <Link className="type-label underline" href="/cabinet/queue">{t('queue.client.openTicket')}</Link>
                            : notice.book ? <Link className="type-label underline" href={bookHref}>{t('queue.client.book')}</Link> : undefined}
                    />
                ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" isLoading={joining} disabled={!chosen?.available || joining} onClick={() => void join()} data-testid="walk-in-queue-join">
                    {t('queue.client.join')}
                </Button>
                <Button type="button" variant="ghost" onClick={onCancel}>{t('queue.add.cancel', 'Отмена')}</Button>
                {canBook ? (
                    <Link href={bookHref} className={buttonStyles({ variant: 'outline' })}>{t('queue.client.book')}</Link>
                ) : null}
            </div>
        </div>
    );
}
