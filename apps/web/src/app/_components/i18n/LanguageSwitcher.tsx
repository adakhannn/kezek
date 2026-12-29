'use client';

import { clsx } from 'clsx';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import {useLanguage} from './LanguageProvider';
import { takeEarlyLanguageTap } from './earlyLanguageTap';

type Locale = 'ky' | 'ru' | 'en';

/** Each language in its own words, the same in every locale; the order matches the app's. */
export const LANGUAGES: ReadonlyArray<{ code: Locale; name: string }> = [
    { code: 'ky', name: 'Кыргызча' },
    { code: 'ru', name: 'Русский' },
    { code: 'en', name: 'English' },
];

/**
 * The language control of the header, the same at every width: a globe and the current language by its
 * own name, opening the list of languages. The globe is for a visitor who cannot read the page; the
 * full names replace the KG / RU / EN codes («KG» is a country). The app has the same control.
 */
export function LanguageSwitcher() {
    const {locale, setLocale, t} = useLanguage();
    const router = useRouter();
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const menuId = useId();
    const current = LANGUAGES.find(({ code }) => code === locale) ?? LANGUAGES[1];

    useEffect(() => {
        const timer = window.setTimeout(() => {
            if (takeEarlyLanguageTap()) setIsOpen(true);
        }, 0);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();

        const onPointerDown = (event: MouseEvent | TouchEvent) => {
            if (event.target instanceof Node && !containerRef.current?.contains(event.target)) setIsOpen(false);
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('touchstart', onPointerDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('touchstart', onPointerDown);
        };
    }, [isOpen]);

    const closeToTrigger = () => {
        setIsOpen(false);
        triggerRef.current?.focus();
    };

    const choose = (code: Locale) => {
        closeToTrigger();
        // The language shown may be a guess (the browser's): picking it makes it the visitor's choice.
        setLocale(code);
        if (code !== locale) router.refresh();
    };

    const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeToTrigger();
            return;
        }
        if (event.key === 'Tab') {
            setIsOpen(false);
            return;
        }
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        items[(next + items.length) % items.length]?.focus();
    };

    return (
        <div className="relative shrink-0" ref={containerRef}>
            <button
                ref={triggerRef}
                type="button"
                onClick={() => setIsOpen((previous) => !previous)}
                onKeyDown={(event) => {
                    if (event.key !== 'ArrowDown' || isOpen) return;
                    event.preventDefault();
                    setIsOpen(true);
                }}
                aria-label={`${t('header.language')}: ${current.name}`}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                aria-controls={isOpen ? menuId : undefined}
                className="kz-on-facade kz-select inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] px-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] lg:px-3"
                data-testid="language-trigger"
            >
                <svg className="h-5 w-5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
                </svg>
                <span lang={current.code}>{current.name}</span>
                {/* The narrowest phones keep the name and drop the arrow. */}
                <svg
                    aria-hidden="true"
                    className={clsx('h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-[var(--motion-base)] max-[359px]:hidden', isOpen && 'rotate-180')}
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                >
                    <path d="M6 8l4 4 4-4" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </button>

            {isOpen ? (
                <div
                    ref={menuRef}
                    id={menuId}
                    role="menu"
                    aria-label={t('header.language')}
                    onKeyDown={onMenuKeyDown}
                    className="kz-sheet-in absolute right-0 z-[130] mt-2 w-52 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-1.5"
                >
                    {LANGUAGES.map(({ code, name }) => {
                        const active = code === current.code;
                        return (
                            <button
                                key={code}
                                type="button"
                                role="menuitemradio"
                                aria-checked={active}
                                tabIndex={-1}
                                lang={code}
                                onClick={() => choose(code)}
                                className={clsx(
                                    'kz-select flex min-h-11 w-full items-center justify-between gap-3 rounded-[var(--radius-control)] px-3 text-left text-[15px] text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                                    active ? 'bg-[var(--selected-fill)] font-semibold' : 'hover:bg-[var(--surface-raised)]',
                                )}
                            >
                                <span>{name}</span>
                                {active ? (
                                    <svg className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor">
                                        <path d="M5 10.5l3.2 3.2L15 7" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
