'use client';

import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';
import { HOME_SEARCH_MAX } from './homeModel';

import { VoiceButton, withVoice } from '@/components/VoiceButton';

/** After this pause in typing the list below answers. */
const PAUSE_MS = 350;
/** The keyboard of a phone has come up by then. */
const KEYBOARD_MS = 250;

const matches = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

/**
 * The search of the home page (direction §3.4): the list under it answers while somebody types; Enter answers at once. Words can be said
 * instead of typed. `kept`: the other filters, for an Enter pressed before the page has started to work.
 */
export function HomeSearchField({ q, kept, onSearch, onNote }: {
    /** The words the list stands on. */
    q: string;
    kept: Record<string, string>;
    onSearch: (query: string) => void;
    /** A hint of the microphone; '' clears it. */
    onNote: (note: string) => void;
}) {
    const { t } = useLanguage();
    const form = useRef<HTMLFormElement | null>(null);
    const field = useRef<HTMLInputElement | null>(null);
    const [typed, setTyped] = useState(q);
    // The words sent and not answered yet. Any other change of `q` came from outside (Back, «Показать все», the logo): the field follows it.
    const [asked, setAsked] = useState<readonly string[]>([]);
    const [seen, setSeen] = useState(q);
    if (q !== seen) {
        setSeen(q);
        const own = asked.indexOf(q);
        setAsked(own < 0 ? [] : asked.slice(own + 1));
        if (own < 0) setTyped(q);
    }

    const wanted = typed.trim();
    const last = asked.length > 0 ? asked[asked.length - 1] : q;
    const ask = useCallback((query: string) => {
        setAsked((known) => [...known, query]);
        onSearch(query);
    }, [onSearch]);

    useEffect(() => {
        // One letter fits half of the list: the next one is on its way, and Enter still asks.
        if (wanted === last || wanted.length === 1) return;
        const timer = window.setTimeout(() => ask(wanted), PAUSE_MS);
        return () => window.clearTimeout(timer);
    }, [ask, last, wanted]);

    useEffect(() => {
        // Typed on a slow phone before the page started to work: the browser kept the words, the page has not seen them.
        const timer = window.setTimeout(() => {
            if (field.current && field.current.value !== field.current.defaultValue) setTyped(field.current.value);
        }, 0);
        return () => window.clearTimeout(timer);
    }, []);

    // On a phone the answers appear between the field and the keyboard.
    const bringUp = () => {
        if (!matches('(pointer: coarse)')) return;
        window.setTimeout(() => {
            form.current?.scrollIntoView({ block: 'start', behavior: matches('(prefers-reduced-motion: reduce)') ? 'auto' : 'smooth' });
        }, KEYBOARD_MS);
    };

    return (
        <form
            ref={form}
            role="search"
            action="/"
            className={styles.search}
            onSubmit={(event) => {
                event.preventDefault();
                if (wanted !== last) ask(wanted);
                field.current?.blur();
            }}
        >
            <Search aria-hidden="true" className={styles.searchIcon} strokeWidth={1.8} />
            <input
                ref={field}
                type="search"
                name="q"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onFocus={bringUp}
                maxLength={HOME_SEARCH_MAX}
                placeholder={t('home.search.placeholder')}
                aria-label={t('home.search.label')}
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                data-testid="home-search"
            />
            {Object.entries(kept).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            {typed ? (
                <button
                    type="button"
                    aria-label={t('home.search.clear')}
                    onClick={() => {
                        setTyped('');
                        if (last !== '') ask('');
                        field.current?.focus();
                    }}
                    data-testid="home-search-clear"
                >
                    <X aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
                </button>
            ) : (
                <VoiceButton plain onText={(text) => setTyped((words) => withVoice(words, text, HOME_SEARCH_MAX))} onNote={onNote} />
            )}
        </form>
    );
}
