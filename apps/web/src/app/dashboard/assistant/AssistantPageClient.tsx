'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { useDashboardBizId } from '../components/DashboardBizContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { parseSseFrames } from '@/lib/assistant/assistantSse';
import { financeIntlLocale } from '@/lib/finance/financeFormat';

type ChatMessage = { role: 'user' | 'assistant'; content: string };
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
};
const PLANS = new Set(['start', 'studio', 'salon', 'network']);

const fill = (text: string, values: Record<string, string | number>) =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The conversation is kept only in this tab (sessionStorage per business), never on the server. */
function storageKey(bizId: string | null) {
    return `kezek_assistant_chat:${bizId ?? 'none'}`;
}

function readStored(bizId: string | null): ChatMessage[] {
    try {
        const raw = window.sessionStorage.getItem(storageKey(bizId));
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return Array.isArray(parsed)
            ? parsed.filter((m): m is ChatMessage => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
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
    const endRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => { setMessages(readStored(bizId)); }, [bizId]);
    useEffect(() => {
        try { window.sessionStorage.setItem(storageKey(bizId), JSON.stringify(messages)); } catch { /* storage full or off */ }
    }, [bizId, messages]);
    useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, status]);
    useEffect(() => () => abortRef.current?.abort(), []);

    const loadQuota = useCallback(async () => {
        try {
            const response = await fetch('/api/dashboard/assistant/quota', { cache: 'no-store' });
            const json = (await response.json()) as Partial<Quota> & { ok?: boolean };
            if (!response.ok || !json.ok) throw new Error('quota');
            setQuota({ enabled: !!json.enabled, used: json.used ?? 0, quota: json.quota ?? 0, plan_code: json.plan_code ?? null, resets_at: json.resets_at ?? null,
                exhausted_reason: json.exhausted_reason === 'quota' || json.exhausted_reason === 'cost_cap' ? json.exhausted_reason : null });
            setQuotaError(false);
        } catch {
            setQuotaError(true);
        }
    }, []);
    useEffect(() => { void loadQuota(); }, [loadQuota]);

    const formatDate = (iso: string | null) => {
        if (!iso) return '';
        try {
            return new Intl.DateTimeFormat(financeIntlLocale(locale), { day: 'numeric', month: 'long' }).format(new Date(iso));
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
        let failed: string | null = null;
        try {
            const response = await fetch('/api/dashboard/assistant/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messages: sent.slice(-(ASSISTANT_LIMITS.maxHistoryMessages + 1)), locale }),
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
                            setMessages([...sent, { role: 'assistant', content: answer }]);
                        } else if (frame.event === 'tool') {
                            setStatus(t(TOOL_KEYS[frame.data.name] ?? 'assistant.tool.other'));
                        } else if (frame.event === 'done') {
                            finished = true;
                            setQuota((current) => (current ? { ...current, used: frame.data.used, quota: frame.data.quota } : current));
                        } else if (frame.event === 'error') {
                            finished = true;
                            failed = frame.data.message || t('assistant.error.generic');
                        }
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
            setMessages(answer ? [...sent, { role: 'assistant', content: answer }] : history);
            setFailure({ message: failed, question: answer ? '' : text });
            void loadQuota();
        }
    }, [busy, loadQuota, locale, t]);

    const submit = (event: FormEvent) => {
        event.preventDefault();
        void ask(input, messages.filter((m) => m.content.length > 0));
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
                        (message.content || message.role === 'user') && (
                            <li
                                key={index}
                                className={message.role === 'user'
                                    ? 'ml-auto max-w-[85%] rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-4 py-3'
                                    : 'max-w-[95%] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3'}
                            >
                                <p className="type-caption mb-1 text-[var(--text-secondary)]">{message.role === 'user' ? t('assistant.you') : t('assistant.bot')}</p>
                                <p className="type-body whitespace-pre-wrap text-[var(--text-primary)]">{message.content}</p>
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
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                if (!tooLong) void ask(input, messages.filter((m) => m.content.length > 0));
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
