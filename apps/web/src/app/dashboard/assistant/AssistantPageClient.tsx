'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { useDashboardBizId } from '../components/DashboardBizContext';

import { AssistantDraftCard, formatDraftSummary, type DraftCardState } from './AssistantDraftCard';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ChatText } from '@/components/ChatText';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { parseSseFrames } from '@/lib/assistant/assistantSse';
import { BILLING_TIME_ZONE } from '@/lib/billing/billingFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/** drafts: the booking draft cards of an answer (v2); they stay on the page only, never in the history sent back. */
type ChatMessage = { role: 'user' | 'assistant'; content: string; drafts?: DraftCardState[] };
type Reason = 'quota' | 'cost_cap';
type Quota = { enabled: boolean; used: number; quota: number; plan_code: string | null; resets_at: string | null; exhausted_reason: Reason | null };
type Exhausted = { reason: Reason; used: number; quota: number; requiredPlan: string | null };
type Failure = { message: string; question: string };

const SUGGESTIONS = ['assistant.suggestion.1', 'assistant.suggestion.2', 'assistant.suggestion.3', 'assistant.suggestion.4', 'assistant.suggestion.5'] as const;
const TOOL_KEYS: Record<string, string> = {
    get_report: 'assistant.tool.get_report',
    list_branches_and_staff: 'assistant.tool.list_branches_and_staff',
    get_upcoming_load: 'assistant.tool.get_upcoming_load',
    get_lapsed_clients: 'assistant.tool.get_lapsed_clients',
    find_clients: 'assistant.tool.find_clients',
    list_services: 'assistant.tool.list_services',
    find_free_slots: 'assistant.tool.find_free_slots',
    propose_booking: 'assistant.tool.propose_booking',
};
const PLANS = new Set(['start', 'studio', 'salon', 'network']);

const fill = (text: string, values: Record<string, string | number>) =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The conversation is kept only in this tab (sessionStorage per business), never on the server. */
function storageKey(bizId: string | null) {
    return `kezek_assistant_chat:${bizId ?? 'none'}`;
}

/** The history the chat API takes: text only (cards are not part of the conversation the model sees). */
const textOnly = (list: ChatMessage[]) => list.filter((m) => m.content.length > 0).map(({ role, content }) => ({ role, content }));

function validDrafts(value: unknown): DraftCardState[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const list = value.filter((d): d is DraftCardState => !!d && typeof d.id === 'string' && typeof d.expires_at === 'string'
        && !!d.summary && typeof d.summary === 'object' && typeof d.status === 'string')
        // A card left mid-confirm by a reload: the server knows the outcome; the person can press again safely.
        .map((d) => (d.status === 'confirming' ? { ...d, status: 'proposed' as const, pending: false } : { ...d, pending: false }));
    return list.length > 0 ? list : undefined;
}

function readStored(bizId: string | null): ChatMessage[] {
    try {
        const raw = window.sessionStorage.getItem(storageKey(bizId));
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return Array.isArray(parsed)
            ? parsed.filter((m): m is ChatMessage => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                .map((m) => ({ role: m.role, content: m.content, ...(validDrafts(m.drafts) ? { drafts: validDrafts(m.drafts) } : {}) }))
            : [];
    } catch {
        return [];
    }
}

export default function AssistantPageClient() {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const [quota, setQuota] = useState<Quota | null>(null);
    const [quotaError, setQuotaError] = useState(false);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [failure, setFailure] = useState<Failure | null>(null);
    const [exhausted, setExhausted] = useState<Exhausted | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const endRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => { setMessages(readStored(bizId)); }, [bizId]);
    useEffect(() => {
        try { window.sessionStorage.setItem(storageKey(bizId), JSON.stringify(messages)); } catch { /* storage full or off */ }
    }, [bizId, messages]);
    useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, status]);
    useEffect(() => () => abortRef.current?.abort(), []);

    const loadQuota = useCallback(async () => {
        try {
            const response = await fetch('/api/dashboard/assistant/quota', { cache: 'no-store', headers: bizHeaders(bizId) });
            const json = (await response.json()) as Partial<Quota> & { ok?: boolean; message?: string };
            // Another business is open now: the server's text says so (an error already shown stays).
            if (response.status === 409 && json.message) setFailure((shown) => shown ?? { message: json.message!, question: '' });
            if (!response.ok || !json.ok) throw new Error('quota');
            setQuota({ enabled: !!json.enabled, used: json.used ?? 0, quota: json.quota ?? 0, plan_code: json.plan_code ?? null, resets_at: json.resets_at ?? null,
                exhausted_reason: json.exhausted_reason === 'quota' || json.exhausted_reason === 'cost_cap' ? json.exhausted_reason : null });
            setQuotaError(false);
        } catch {
            setQuotaError(true);
        }
    }, [bizId]);
    useEffect(() => { void loadQuota(); }, [loadQuota]);

    const formatDate = (iso: string | null) => {
        if (!iso) return '';
        try {
            return formatLocalizedDate(new Date(iso), locale, { day: 'numeric', month: 'long', timeZone: BILLING_TIME_ZONE });
        } catch {
            return iso.slice(0, 10);
        }
    };
    const planName = (code: string | null) => (code && PLANS.has(code) ? t(`assistant.plan.${code}`) : code ?? '');

    const ask = useCallback(async (question: string, history: ChatMessage[]) => {
        const text = question.trim();
        if (!text || busy) return;
        setFailure(null);
        setExhausted(null);
        setBusy(true);
        setStatus(t('assistant.thinking'));
        const sent: ChatMessage[] = [...history, { role: 'user', content: text }];
        setMessages([...sent, { role: 'assistant', content: '' }]);
        setInput('');
        const controller = new AbortController();
        abortRef.current = controller;
        let answer = '';
        let drafts: DraftCardState[] = [];
        const current = (): ChatMessage => ({ role: 'assistant', content: answer, ...(drafts.length ? { drafts } : {}) });
        let failed: string | null = null;
        try {
            const response = await fetch('/api/dashboard/assistant/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ messages: textOnly(sent).slice(-(ASSISTANT_LIMITS.maxHistoryMessages + 1)), locale }),
                signal: controller.signal,
            });
            if (!response.ok || !response.body) {
                const json = (await response.json().catch(() => null)) as
                    { error?: string; message?: string; details?: { reason?: string; used?: number; quota?: number; required_plan?: string | null } } | null;
                if (response.status === 429 && json?.error === 'assistant_quota_exhausted') {
                    setExhausted({ reason: json.details?.reason === 'cost_cap' ? 'cost_cap' : 'quota', used: json.details?.used ?? 0, quota: json.details?.quota ?? 0, requiredPlan: json.details?.required_plan ?? null });
                    setMessages(history);
                    void loadQuota();
                    return;
                }
                failed = json?.message || t('assistant.error.generic');
            } else {
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                let finished = false;
                for (;;) {
                    const { value, done } = await reader.read();
                    // The last read flushes the decoder (a multi-byte character split across chunks).
                    buffer += done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
                    const parsed = parseSseFrames(buffer);
                    buffer = parsed.rest;
                    for (const frame of parsed.frames) {
                        if (frame.event === 'delta') {
                            answer += frame.data.text;
                            setStatus(null);
                            setMessages([...sent, current()]);
                        } else if (frame.event === 'draft') {
                            drafts = [...drafts, { id: frame.data.draft_id, expires_at: frame.data.expires_at, summary: frame.data.summary, status: 'proposed' }];
                            setMessages([...sent, current()]);
                        } else if (frame.event === 'tool') {
                            setStatus(t(TOOL_KEYS[frame.data.name] ?? 'assistant.tool.other'));
                        } else if (frame.event === 'done') {
                            finished = true;
                            setQuota((current) => (current ? { ...current, used: frame.data.used, quota: frame.data.quota } : current));
                        } else if (frame.event === 'error') {
                            finished = true;
                            failed = frame.data.message || t('assistant.error.generic');
                        }
                        // tool_result is diagnostics for the stream (an error code per call): nothing to show.
                    }
                    if (done) break;
                }
                // A stream that ends without done or error was cut (network, platform): show it as interrupted.
                if (!finished) failed = t('assistant.error.interrupted');
            }
        } catch {
            if (controller.signal.aborted) return;
            failed = t('assistant.error.generic');
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setBusy(false);
            setStatus(null);
        }
        if (failed) {
            // A partial answer stays on screen; an empty one is taken back so a retry asks the same question again.
            const kept = answer || drafts.length > 0;
            setMessages(kept ? [...sent, current()] : history);
            setFailure({ message: failed, question: kept ? '' : text });
            void loadQuota();
        }
    }, [bizId, busy, loadQuota, locale, t]);

    /** Updates one draft card wherever it is in the conversation. */
    const updateDraft = useCallback((id: string, change: Partial<DraftCardState>) => {
        setMessages((list) => list.map((message) => (message.drafts?.some((d) => d.id === id)
            ? { ...message, drafts: message.drafts.map((d) => (d.id === id ? { ...d, ...change } : d)) }
            : message)));
    }, []);

    /** «Записать»: the only way a booking is made from the assistant (the server books with this person's session). */
    const confirmDraft = useCallback(async (draft: DraftCardState, contact: { phone: string; name: string } | null) => {
        updateDraft(draft.id, { status: 'confirming', error: null });
        try {
            const response = await fetch(`/api/dashboard/assistant/drafts/${draft.id}/confirm`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify(contact ? { client_phone: contact.phone, client_name: contact.name } : {}),
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; booking_id?: string; error?: string; message?: string } | null;
            if (response.ok && json?.ok && typeof json.booking_id === 'string') {
                updateDraft(draft.id, { status: 'confirmed', bookingId: json.booking_id });
            } else if (json?.error === 'assistant_slot_taken') {
                updateDraft(draft.id, { status: 'slot_taken' });
            } else if (json?.error === 'assistant_draft_expired') {
                updateDraft(draft.id, { status: 'expired' });
            } else if (json?.error === 'assistant_draft_cancelled') {
                updateDraft(draft.id, { status: 'cancelled' });
            } else {
                updateDraft(draft.id, { status: 'error', error: json?.message || t('assistant.draft.error') });
            }
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('assistant.draft.error') });
        }
    }, [bizId, t, updateDraft]);

    /**
     * «Изменить/Отмена»: the draft can no longer be booked; the person writes what to change. The card changes only on
     * the server's answer: cancelled or expired → «Отменено»; already booked → «Записано» with the link; busy or a
     * failure → the card stays as it was, with an error line.
     */
    const cancelDraft = useCallback(async (draft: DraftCardState) => {
        updateDraft(draft.id, { pending: true, error: null });
        try {
            const response = await fetch(`/api/dashboard/assistant/drafts/${draft.id}/cancel`, { method: 'POST', headers: bizHeaders(bizId) });
            const json = (await response.json().catch(() => null)) as
                { ok?: boolean; status?: string; error?: string; message?: string; details?: { booking_id?: string | null } } | null;
            if (response.ok && json?.ok && (json.status === 'cancelled' || json.status === 'expired')) {
                updateDraft(draft.id, { status: json.status, pending: false });
                inputRef.current?.focus();
            } else if (json?.error === 'assistant_draft_confirmed') {
                updateDraft(draft.id, { status: 'confirmed', bookingId: json.details?.booking_id ?? null, pending: false });
            } else {
                updateDraft(draft.id, { status: 'error', error: json?.message || t('assistant.draft.cancelFailed'), pending: false });
            }
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('assistant.draft.cancelFailed'), pending: false });
        }
    }, [bizId, t, updateDraft]);

    /** «Спросить другое время»: the question goes into the input, the person sends it (a question counts). */
    const askOther = useCallback((draft: DraftCardState) => {
        setInput(fill(t('assistant.draft.askOtherQuestion'), { summary: formatDraftSummary(draft.summary, locale, t) }).slice(0, ASSISTANT_LIMITS.maxQuestionChars));
        inputRef.current?.focus();
    }, [locale, t]);

    const submit = (event: FormEvent) => {
        event.preventDefault();
        void ask(input, messages.filter((m) => m.content.length > 0 || m.drafts));
    };

    const clear = () => {
        abortRef.current?.abort();
        setMessages([]);
        setFailure(null);
        setExhausted(null);
    };

    const left = quota ? Math.max(0, quota.quota - quota.used) : null;
    const tooLong = input.trim().length > ASSISTANT_LIMITS.maxQuestionChars;
    const outOfQuestions = !!exhausted || (quota !== null && quota.quota > 0 && (left === 0 || quota.exhausted_reason !== null));
    const costCapped = exhausted ? exhausted.reason === 'cost_cap' : quota?.exhausted_reason === 'cost_cap';

    if (quota && !quota.enabled) return <EmptyState title={t('assistant.unavailable')} />;

    return (
        <section className="space-y-4" data-testid="assistant-page">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="type-label text-[var(--text-primary)]" data-testid="assistant-remaining">
                    {quota ? fill(t('assistant.remaining'), { left: left ?? 0, quota: quota.quota }) : quotaError ? '' : t('assistant.loading')}
                </p>
                {messages.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={clear} disabled={busy}>{t('assistant.clear')}</Button>
                )}
            </div>
            <p className="type-caption text-[var(--text-secondary)]">{t('assistant.privacy')} {t('assistant.readOnly')}</p>

            {messages.length === 0 && !outOfQuestions && (
                <div className="space-y-3">
                    <EmptyState compact title={t('assistant.empty.title')} description={t('assistant.empty.text')} />
                    <p className="type-label text-[var(--text-secondary)]">{t('assistant.suggestions.title')}</p>
                    <div className="flex flex-wrap gap-2">
                        {SUGGESTIONS.map((key) => (
                            <button
                                key={key}
                                type="button"
                                disabled={busy}
                                onClick={() => void ask(t(key), [])}
                                className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-1.5 text-left text-sm text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
                            >
                                {t(key)}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {messages.length > 0 && (
                <ol className="space-y-3" aria-live="polite" data-testid="assistant-messages">
                    {messages.map((message, index) => (
                        (message.content || message.role === 'user' || message.drafts) && (
                            <li
                                key={index}
                                className={message.role === 'user'
                                    ? 'ml-auto max-w-[85%] rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-4 py-3'
                                    : 'max-w-[95%] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3'}
                            >
                                <p className="type-caption mb-1 text-[var(--text-secondary)]">{message.role === 'user' ? t('assistant.you') : t('assistant.bot')}</p>
                                {message.content && (message.role === 'assistant'
                                    ? <ChatText text={message.content} className="type-body text-[var(--text-primary)]" />
                                    : <p className="type-body whitespace-pre-wrap text-[var(--text-primary)]">{message.content}</p>)}
                                {message.drafts?.map((draft) => (
                                    <AssistantDraftCard key={draft.id} draft={draft} onConfirm={(d, contact) => void confirmDraft(d, contact)}
                                        onCancel={(d) => void cancelDraft(d)} onAskOther={askOther} />
                                ))}
                            </li>
                        )
                    ))}
                </ol>
            )}

            {status && <p className="type-caption text-[var(--text-secondary)]" role="status" data-testid="assistant-status">{status}</p>}

            {failure && (
                <div role="alert" className="space-y-2 rounded-[var(--radius-card)] border border-[var(--status-danger,#dc2626)] px-4 py-3" data-testid="assistant-error">
                    <p className="type-label text-[var(--text-primary)]">{t('assistant.error.title')}</p>
                    <p className="type-body text-[var(--text-secondary)]">{failure.message}</p>
                    {failure.question && (
                        <Button variant="secondary" size="sm" onClick={() => void ask(failure.question, messages)} disabled={busy}>{t('assistant.retry')}</Button>
                    )}
                </div>
            )}

            {outOfQuestions ? (
                <div className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-4" data-testid="assistant-exhausted">
                    <p className="type-label text-[var(--text-primary)]">{t('assistant.exhausted.title')}</p>
                    <p className="type-body text-[var(--text-secondary)]">
                        {fill(t(costCapped ? 'assistant.exhausted.costCap' : 'assistant.exhausted.text'), {
                            used: exhausted?.used ?? quota?.used ?? 0,
                            quota: exhausted?.quota ?? quota?.quota ?? 0,
                            date: formatDate(quota?.resets_at ?? null),
                        })}
                        {exhausted?.requiredPlan ? ` ${fill(t('assistant.exhausted.upgrade'), { plan: planName(exhausted.requiredPlan) })}` : ''}
                    </p>
                    <Link href="/dashboard/billing" className="type-label font-medium text-[var(--accent-primary)] hover:underline">
                        {t('assistant.exhausted.action')}
                    </Link>
                </div>
            ) : (
                <form onSubmit={submit} className="space-y-2">
                    <label htmlFor="assistant-question" className="sr-only">{t('assistant.input.label')}</label>
                    <textarea
                        id="assistant-question"
                        ref={inputRef}
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                if (!tooLong) void ask(input, messages.filter((m) => m.content.length > 0 || m.drafts));
                            }
                        }}
                        rows={3}
                        placeholder={t('assistant.input.placeholder')}
                        disabled={busy}
                        className="w-full resize-y rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                        <span className={`type-caption ${tooLong ? 'text-[var(--status-danger,#dc2626)]' : 'text-[var(--text-secondary)]'}`}>
                            {fill(t('assistant.input.counter'), { count: input.trim().length, max: ASSISTANT_LIMITS.maxQuestionChars })}
                        </span>
                        <Button type="submit" disabled={busy || !input.trim() || tooLong} data-testid="assistant-send">{t('assistant.send')}</Button>
                    </div>
                </form>
            )}
            <div ref={endRef} />
        </section>
    );
}
