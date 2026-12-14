'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import type { DraftSummary } from '@/lib/assistant/assistantBookingEngine';
import { financeIntlLocale } from '@/lib/finance/financeFormat';

/**
 * A booking draft of «Помощник» (docs/assistant/ASSISTANT.md §v2). The assistant only prepared it: the booking is
 * created when the person presses «Записать» here (POST /api/dashboard/assistant/drafts/[id]/confirm). A new client's
 * phone is typed here and goes to that endpoint only, never to the assistant.
 */

export type DraftStatus = 'proposed' | 'confirming' | 'confirmed' | 'slot_taken' | 'expired' | 'cancelled' | 'error';

export type DraftCardState = {
    id: string;
    expires_at: string;
    summary: DraftSummary;
    status: DraftStatus;
    bookingId?: string | null;
    error?: string | null;
    /** A cancel is on its way: the card keeps its state until the server answers. */
    pending?: boolean;
};

type Translate = (key: string, fallback?: string) => string;

/** «Айгуль Б. · Стрижка · Азамат · чт, 18 дек., 14:00–15:00 · 800 сом» in the business time zone. */
export function formatDraftSummary(summary: DraftSummary, locale: string, t: Translate): string {
    const tz = summary.tz || 'Asia/Bishkek';
    const intl = financeIntlLocale(locale as 'ru' | 'ky' | 'en');
    let when = '';
    try {
        const day = new Intl.DateTimeFormat(intl, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(summary.start_at));
        const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
        when = `${day}, ${time(summary.start_at)}–${time(summary.end_at)}`;
    } catch {
        when = summary.start_at.slice(0, 16).replace('T', ' ');
    }
    const som = t('assistant.draft.som');
    const price = summary.price_to > summary.price_from
        ? `${summary.price_from}–${summary.price_to} ${som}`
        : summary.price_from > 0 ? `${summary.price_from} ${som}` : '';
    return [
        summary.client.name ?? t(summary.client.new ? 'assistant.draft.newClient' : 'assistant.draft.clientUnnamed'),
        summary.services.map((service) => service.name).join(' + '),
        summary.staff_name ?? '',
        summary.multi_branch ? summary.branch_name ?? '' : '',
        when,
        price,
    ].filter(Boolean).join(' · ');
}

/** The same rule as the server (normalizeClientName): letters, spaces, hyphen, apostrophe; at most 60. */
const NAME = /^\p{L}[\p{L}\p{M}' \u2019-]*$/u;
function nameOk(raw: string): boolean {
    const name = raw.trim().replace(/\s+/g, ' ');
    return name.length >= 1 && name.length <= 60 && NAME.test(name);
}

const E164 = /^\+[1-9]\d{7,14}$/;
/** The same rule as the server (normalizeContactPhone): spaces, dashes and brackets dropped, a local 0XXX… is Kyrgyz. */
function phoneOk(raw: string): boolean {
    let phone = raw.trim().replace(/[\s()-]/g, '');
    if (/^0\d{9}$/.test(phone)) phone = `+996${phone.slice(1)}`;
    else if (/^996\d{9}$/.test(phone)) phone = `+${phone}`;
    return E164.test(phone);
}

export function AssistantDraftCard(props: {
    draft: DraftCardState;
    onConfirm: (draft: DraftCardState, contact: { phone: string; name: string } | null) => void;
    onCancel: (draft: DraftCardState) => void;
    onAskOther: (draft: DraftCardState) => void;
    now?: () => number;
}) {
    const { t, locale } = useLanguage();
    const { draft } = props;
    const [phone, setPhone] = useState('');
    // A new client's full name: the model's text is only the starting value, the booking gets what the person confirms.
    const [name, setName] = useState(draft.summary.client.full_name ?? draft.summary.client.name ?? '');
    // One «Записать» per press even before the parent re-renders the card as confirming.
    const sent = useRef(false);
    useEffect(() => {
        if (draft.status !== 'confirming') sent.current = false;
    }, [draft.status]);
    const [touched, setTouched] = useState(false);
    const [, setTick] = useState(0);
    // Re-render when the draft runs out, so an open card turns «expired» without a click.
    useEffect(() => {
        if (draft.status !== 'proposed') return;
        const left = Date.parse(draft.expires_at) - Date.now();
        if (!(left > 0)) return;
        const timer = setTimeout(() => setTick((n) => n + 1), Math.min(left + 500, 2_147_000_000));
        return () => clearTimeout(timer);
    }, [draft.status, draft.expires_at]);

    const now = (props.now ?? Date.now)();
    const status: DraftStatus = (draft.status === 'proposed' || draft.status === 'error') && Date.parse(draft.expires_at) <= now ? 'expired' : draft.status;
    const isNew = draft.summary.client.new;
    const open = status === 'proposed' || status === 'error';
    const phoneValid = !isNew || phoneOk(phone);
    const nameValid = !isNew || nameOk(name);

    const confirm = () => {
        setTouched(true);
        if (!phoneValid || !nameValid || sent.current || draft.pending) return;
        sent.current = true;
        props.onConfirm(draft, isNew ? { phone: phone.trim(), name: name.trim().replace(/\s+/g, ' ') } : null);
    };

    return (
        <div className="mt-2 space-y-2 rounded-[var(--radius-card)] border border-[var(--accent-primary)] bg-[var(--surface-raised)] px-3 py-3"
            data-testid="assistant-draft" data-status={status}>
            <p className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.title')}</p>
            <p className="type-label text-[var(--text-primary)]" data-testid="assistant-draft-summary">{formatDraftSummary(draft.summary, locale, t)}</p>

            {open && isNew && (
                <div className="space-y-2">
                    <label className="block space-y-1">
                        <span className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.nameLabel')}</span>
                        <input type="text" autoComplete="off" value={name} maxLength={60} onChange={(event) => setName(event.target.value)}
                            data-testid="assistant-draft-name"
                            className="w-full rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none" />
                    </label>
                    {touched && !nameValid && <p className="type-caption text-[var(--status-danger,#dc2626)]" role="alert">{t('assistant.draft.nameInvalid')}</p>}
                    <label className="block space-y-1">
                        <span className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.phoneLabel')}</span>
                        <input type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(event) => setPhone(event.target.value)}
                            placeholder={t('assistant.draft.phonePlaceholder')} data-testid="assistant-draft-phone"
                            className="w-full rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none" />
                    </label>
                    <p className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.phoneHint')}</p>
                    {touched && !phoneValid && <p className="type-caption text-[var(--status-danger,#dc2626)]" role="alert">{t('assistant.draft.phoneInvalid')}</p>}
                </div>
            )}

            {status === 'error' && draft.error && <p className="type-caption text-[var(--status-danger,#dc2626)]" role="alert">{draft.error}</p>}

            {open && (
                <>
                    <p className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.notice')}</p>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={confirm} disabled={draft.pending || (isNew && (!phone.trim() || !name.trim()))} data-testid="assistant-draft-confirm">{t('assistant.draft.confirm')}</Button>
                        <Button size="sm" variant="secondary" onClick={() => props.onCancel(draft)} disabled={draft.pending} data-testid="assistant-draft-cancel">{t('assistant.draft.change')}</Button>
                    </div>
                </>
            )}
            {status === 'confirming' && <p className="type-caption text-[var(--text-secondary)]" role="status">{t('assistant.draft.confirming')}</p>}
            {status === 'confirmed' && (
                <p className="type-label text-[var(--text-primary)]" role="status">
                    {t('assistant.draft.confirmed')}
                    {draft.bookingId && (
                        <>
                            {' · '}
                            <Link href={`/booking/${draft.bookingId}`} className="font-medium text-[var(--accent-primary)] hover:underline">{t('assistant.draft.open')}</Link>
                        </>
                    )}
                </p>
            )}
            {status === 'slot_taken' && (
                <div className="space-y-2">
                    <p className="type-caption text-[var(--status-danger,#dc2626)]" role="alert">{t('assistant.draft.slotTaken')}</p>
                    <Button size="sm" variant="secondary" onClick={() => props.onAskOther(draft)} data-testid="assistant-draft-ask-other">{t('assistant.draft.askOther')}</Button>
                </div>
            )}
            {status === 'expired' && <p className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.expired')}</p>}
            {status === 'cancelled' && <p className="type-caption text-[var(--text-secondary)]">{t('assistant.draft.cancelled')}</p>}
        </div>
    );
}
