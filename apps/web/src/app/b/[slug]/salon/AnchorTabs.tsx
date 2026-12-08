'use client';

import { clsx } from 'clsx';
import { useEffect, useState } from 'react';

export type AnchorTab = { id: string; label: string };

/** Header (64) + the tabs (48): a section counts as current once its top passes this line. */
const ACTIVE_LINE = 120;

function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Scrolls to a section of the page: smooth after a tap, instant with reduced motion (direction §6). */
export function scrollToSection(id: string) {
    const element = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!element || typeof element.scrollIntoView !== 'function') return;
    element.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

/**
 * «Услуги / Мастера / Филиалы / О салоне» under the site header (direction §5.2 item 6): sticky on the
 * canvas with a hairline under it; the current section has ink text and a 2 px ink underline. A tap
 * scrolls to the section; scrolling moves the underline. No sliding indicator (tab switches never animate).
 */
export function AnchorTabs({ tabs, label }: { tabs: readonly AnchorTab[]; label: string }) {
    const [active, setActive] = useState(tabs[0]?.id ?? '');
    const ids = tabs.map((tab) => tab.id).join('|');

    useEffect(() => {
        const list = ids.split('|').filter(Boolean);
        if (!list.length) return undefined;
        let frame = 0;
        const update = () => {
            frame = 0;
            let current = list[0];
            for (const id of list) {
                const element = document.getElementById(id);
                if (element && element.getBoundingClientRect().top - ACTIVE_LINE <= 1) current = id;
            }
            // At the very bottom the last section is current even when it is too short to reach the line.
            if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = list[list.length - 1];
            setActive(current);
        };
        const onScroll = () => {
            if (!frame) frame = window.requestAnimationFrame(update);
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            window.removeEventListener('scroll', onScroll);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, [ids]);

    if (tabs.length < 2) return null;

    return (
        <nav
            aria-label={label}
            className="sticky top-16 z-30 -mx-4 border-b border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 sm:mx-0 sm:px-0"
            data-testid="salon-anchor-tabs"
        >
            <ul className="-mb-px flex gap-5 overflow-x-auto [scrollbar-width:none]">
                {tabs.map((tab) => {
                    const current = tab.id === active;
                    return (
                        <li key={tab.id} className="shrink-0">
                            <a
                                href={`#${tab.id}`}
                                aria-current={current ? 'location' : undefined}
                                onClick={(event) => {
                                    event.preventDefault();
                                    setActive(tab.id);
                                    scrollToSection(tab.id);
                                }}
                                className={clsx(
                                    'kz-type-callout inline-flex h-12 items-center border-b-2 transition-colors duration-[var(--motion-select)]',
                                    current
                                        ? 'border-[var(--ink-fill)] text-[var(--text-primary)]'
                                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                                )}
                            >
                                {tab.label}
                            </a>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
