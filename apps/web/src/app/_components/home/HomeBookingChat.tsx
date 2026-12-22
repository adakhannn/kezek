'use client';

import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { VoiceButton, withVoice } from '@/components/VoiceButton';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import { saveHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';
import { shortAddress } from '@/lib/shortAddress';

/** The server joins the branches' addresses with «; ». */
const shortAddresses = (value: string) => value.split(';').map(shortAddress).filter(Boolean).join('; ');
type Place = { slug: string; name: string; address: string | null };
/** «The same place as last time»: the answer's `previous`. */
const FOUND_KEYS: Record<string, string> = {
    found: 'clientChat.home.previous.found', none: 'clientChat.home.previous.none', sign_in: 'clientChat.home.previous.signIn',
};
type Result = { kind: 'places'; places: Place[]; text: string; previous: string | null } | { kind: 'error'; message: string };

/**
 * «Напишите, куда и когда хотите записаться» (docs/assistant/ASSISTANT.md §v6): the visitor's own words find the
 * businesses with the booking chat on; the chosen one's chat goes on from the same words. Shown only when there is such
 * a business; on any failure of the check it renders nothing and the home page is as it was.
 */
export function HomeBookingChat() {
    const { t } = useLanguage();
    const titleId = useId();
    const [enabled, setEnabled] = useState(false);
    const [input, setInput] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetch('/api/public/assistant', { credentials: 'omit' });
                const json = (await response.json()) as { enabled?: boolean };
                if (!cancelled && response.ok && json.enabled === true) setEnabled(true);
            } catch {
                // Stays hidden.
            }
        })();
        return () => { cancelled = true; };
    }, []);

    if (!enabled) return null;

    const find = async () => {
        const text = input.trim();
        if (!text || busy) return;
        setBusy(true);
        setResult(null);
        setNote('');
        try {
            const response = await fetch('/api/public/assistant/find', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
            });
            const json = (await response.json().catch(() => null)) as { businesses?: Place[]; previous?: string | null; message?: string } | null;
            setResult(response.ok && Array.isArray(json?.businesses)
                ? { kind: 'places', places: json.businesses, text, previous: json.previous ?? null }
                : { kind: 'error', message: json?.message || t('clientChat.home.error') });
        } catch {
            setResult({ kind: 'error', message: t('clientChat.home.error') });
        } finally {
            setBusy(false);
        }
    };
    const onSubmit = (event: FormEvent) => {
        event.preventDefault();
        void find();
    };

    return (
        <section aria-labelledby={titleId} className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="home-chat">
            <h2 id={titleId} className="kz-type-headline text-[var(--text-primary)]">{t('clientChat.home.title')}</h2>
            <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                <textarea
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void find();
                        }
                    }}
                    rows={2}
                    maxLength={CLIENT_ASSISTANT_LIMITS.maxMessageChars}
                    placeholder={t('clientChat.home.placeholder')}
                    aria-label={t('clientChat.home.label')}
                    className="min-h-11 w-full flex-1 resize-none rounded-[var(--radius-control)] border border-[var(--border-default,var(--border-subtle))] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)]"
                    data-testid="home-chat-input"
                />
                <VoiceButton onText={(text) => setInput((typed) => withVoice(typed, text, CLIENT_ASSISTANT_LIMITS.maxMessageChars))} onNote={setNote} disabled={busy} />
                <Button type="submit" disabled={busy || !input.trim()} isLoading={busy} data-testid="home-chat-send">
                    {t(busy ? 'clientChat.home.searching' : 'clientChat.home.send')}
                </Button>
            </form>
            <p className="kz-type-caption mt-2 text-[var(--text-secondary)] empty:hidden" role="status">{note}</p>
            <p className="kz-type-caption mt-2 text-[var(--text-muted)]">{t('clientChat.home.smallPrint')}</p>
            <div aria-live="polite" data-testid="home-chat-result">
                {result?.kind === 'error' ? <p className="kz-type-body mt-3 text-[var(--text-secondary)]">{result.message}</p> : null}
                {result?.kind === 'places' && result.places.length === 0 ? (
                    <p className="kz-type-body mt-3 text-[var(--text-secondary)]">{t('clientChat.home.none')}</p>
                ) : null}
                {result?.kind === 'places' && result.places.length > 0 ? (
                    <>
                        <p className="kz-type-caption mt-3 font-semibold text-[var(--text-secondary)]">{t(FOUND_KEYS[result.previous ?? ''] ?? 'clientChat.home.found')}</p>
                        <ul className="mt-1 divide-y divide-[var(--border-subtle)]">
                            {result.places.map((place) => (
                                <li key={place.slug}>
                                    <Link
                                        href={`/b/${place.slug}`}
                                        onClick={() => saveHomeChatHandoff(place.slug, result.text)}
                                        aria-label={t('clientChat.home.choose').replace('{name}', place.name)}
                                        className="kz-select flex min-h-12 items-center justify-between gap-3 py-2"
                                        data-testid="home-chat-place"
                                    >
                                        <span className="min-w-0">
                                            <span className="kz-type-body-medium block break-words text-[var(--text-primary)]">{place.name}</span>
                                            {place.address ? <span className="kz-type-caption block break-words text-[var(--text-muted)]">{shortAddresses(place.address)}</span> : null}
                                        </span>
                                        <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.7} />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </>
                ) : null}
            </div>
        </section>
    );
}
