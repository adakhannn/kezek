import type { HelpPoints as Points } from '@shared-client/help';
import { Check } from 'lucide-react';

import styles from './help.module.css';

/** What the role gets: three ticks. */
export function HelpGives({ points }: { points: Points }) {
    return (
        <section aria-labelledby="help-gives" className="print:hidden">
            <h2 id="help-gives" className="text-2xl font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{points.title}</h2>
            <ul role="list" className="mt-5 grid gap-5 sm:grid-cols-3 sm:gap-6">
                {points.items.map(([heading, text]) => (
                    <li key={heading} className="flex gap-3.5 sm:block">
                        <span aria-hidden="true" className={styles.number}><Check className="h-5 w-5" strokeWidth={3} /></span>
                        <div className="min-w-0 sm:mt-3">
                            <p className="text-[17px] font-semibold leading-6 text-[var(--text-primary)]">{heading}</p>
                            <p className="mt-1 text-base leading-6 text-[var(--text-secondary)]">{text}</p>
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** Where to start, or the day in short: three amber cards. */
export function HelpPlan({ points }: { points: Points }) {
    return (
        <section aria-labelledby="help-plan" className="break-inside-avoid">
            <h2 id="help-plan" className="text-2xl font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{points.title}</h2>
            <ol role="list" className="mt-5 grid gap-3 sm:grid-cols-3 sm:gap-4 print:mt-2 print:gap-2">
                {points.items.map(([heading, text]) => (
                    <li key={heading} className={styles.plan}>
                        <p className="text-xl font-bold leading-6 tracking-[-0.02em]">{heading}</p>
                        <p className="mt-2 text-[17px] font-medium leading-6">{text}</p>
                    </li>
                ))}
            </ol>
        </section>
    );
}
