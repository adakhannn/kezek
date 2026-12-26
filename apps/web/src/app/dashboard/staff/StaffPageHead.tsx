import type { ReactNode } from 'react';

import Link from '@/components/ui/IntentLink';

/** The head of the pages of one master: the way back in words, whose page it is, and what else can be opened. */
export function StaffPageHead({ back, title, note, children }: { back: { href: string; label: string }; title: string; note?: string; children?: ReactNode }) {
    return (
        <header className="space-y-3">
            <Link href={back.href} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[var(--accent-text)] hover:underline">
                <span aria-hidden="true">‹</span>
                {back.label}
            </Link>
            <div>
                <h1 className="type-page-title break-words text-[var(--text-primary)]">{title}</h1>
                {note ? <p className="mt-1 break-words text-[var(--text-secondary)]">{note}</p> : null}
            </div>
            {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
        </header>
    );
}
