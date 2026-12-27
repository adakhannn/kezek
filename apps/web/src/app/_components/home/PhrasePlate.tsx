'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';

import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import { saveHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';
import { shortAddress } from '@/lib/shortAddress';

type Place = { slug: string; name: string; address: string | null };
type Result = { kind: 'places'; places: Place[]; previous: string | null } | { kind: 'error'; message: string };

/** «The same place as last time»: the answer's `previous`. */
const FOUND_KEYS = {
    found: 'clientChat.home.previous.found', none: 'clientChat.home.previous.none', sign_in: 'clientChat.home.previous.signIn',
} as const;
const foundKey = (previous: string | null) => (previous && previous in FOUND_KEYS
    ? FOUND_KEYS[previous as keyof typeof FOUND_KEYS]
    : 'clientChat.home.found' as const);

/** The server joins the branches' addresses with «; ». */
const shortAddresses = (value: string) => value.split(';').map(shortAddress).filter(Boolean).join('; ');

/**
 * «Подобрать место по этой фразе?» (docs/assistant/ASSISTANT.md §v6): the words that no place, service or street answers go to the booking
 * chat, and the chosen place's chat goes on from the same words. Asked only when somebody has written such a phrase; while the chat is off,
 * or its state is not known, the ordinary message stands here (`otherwise`).
 */
export function PhrasePlate({ q, onShowAll, otherwise }: { q: string; onShowAll: () => void; otherwise: ReactNode }) {
    const { t } = useLanguage();
    const text = q.slice(0, CLIENT_ASSISTANT_LIMITS.maxMessageChars);
    const [enabled, setEnabled] = useState(false);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        let gone = false;
        void (async () => {
            try {
                const response = await fetch('/api/public/assistant', { credentials: 'omit' });
                const json = (await response.json()) as { enabled?: boolean };
                if (!gone && response.ok && json.enabled === true) setEnabled(true);
            } catch {
                // The ordinary message stays.
            }
        })();
        return () => { gone = true; };
    }, []);

    if (!enabled) return otherwise;

    const find = async () => {
        setBusy(true);
        setResult(null);
        try {
            const response = await fetch('/api/public/assistant/find', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
            });
            const json = (await response.json().catch(() => null)) as { businesses?: Place[]; previous?: string | null; message?: string } | null;
            setResult(response.ok && Array.isArray(json?.businesses)
                ? { kind: 'places', places: json.businesses, previous: json.previous ?? null }
                : { kind: 'error', message: json?.message || t('clientChat.home.error') });
        } catch {
            setResult({ kind: 'error', message: t('clientChat.home.error') });
        } finally {
            setBusy(false);
        }
    };

    const places = result?.kind === 'places' ? result.places : [];
    return (
        <li className={styles.message} data-testid="home-phrase">
            <h3>{t('home.phrase.title')}</h3>
            <p>{t('home.phrase.text').replace('{q}', () => text)}</p>
            {places.length === 0 ? (
                <div className={styles.actions}>
                    <Button size="lg" onClick={() => void find()} isLoading={busy} data-testid="home-phrase-find">
                        {t(busy ? 'clientChat.home.searching' : 'home.phrase.find')}
                    </Button>
                    <Button variant="outline" size="lg" onClick={onShowAll}>{t('home.none.showAll')}</Button>
                </div>
            ) : null}
            <div aria-live="polite" data-testid="home-phrase-result">
                {result?.kind === 'error' ? <p>{result.message}</p> : null}
                {result?.kind === 'places' ? <p>{t(places.length > 0 ? foundKey(result.previous) : 'clientChat.home.none')}</p> : null}
                {places.length > 0 ? (
                    <ul className={styles.found}>
                        {places.map((place) => (
                            <li key={place.slug}>
                                <Link
                                    href={`/b/${place.slug}`}
                                    onClick={() => saveHomeChatHandoff(place.slug, text)}
                                    aria-label={t('clientChat.home.choose').replace('{name}', () => place.name)}
                                    className="kz-press"
                                    data-testid="home-phrase-place"
                                >
                                    <b>{place.name}</b>
                                    {place.address ? <span>{shortAddresses(place.address)}</span> : null}
                                </Link>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </div>
        </li>
    );
}
