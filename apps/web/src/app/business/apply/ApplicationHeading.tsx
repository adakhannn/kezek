import type { Ref } from 'react';

/** The one title of the page and, under it, the one thing to know now. It takes the keyboard after the application is sent. */
export function ApplicationHeading({ title, text, headingRef }: { title: string; text: string; headingRef?: Ref<HTMLHeadingElement> }) {
    return (
        <header className="text-center">
            <h1 ref={headingRef} tabIndex={-1} className="type-page-title scroll-mt-24 text-balance text-[var(--text-primary)] outline-none">
                {title}
            </h1>
            <p className="mt-2 text-pretty text-[var(--text-secondary)]">{text}</p>
        </header>
    );
}
