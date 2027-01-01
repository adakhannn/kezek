import type { ReactNode } from 'react';

import styles from './help.module.css';

/** The top of a help page: its name on the sign of Kelchi, hung on a rope. */
export function HelpFront({ title, lead, before, children }: { title: string; lead: ReactNode; before?: ReactNode; children?: ReactNode }) {
    return (
        <header className={styles.front}>
            <div className="mx-auto max-w-[72rem]">
                {before}
                <div className={styles.hang}>
                    <svg viewBox="0 0 152 52" aria-hidden="true" className={styles.rope}>
                        <path d="M14 52 76 11l62 41" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                        <circle cx="76" cy="9" r="8" fill="currentColor" />
                    </svg>
                    <h1 className={styles.sign}>{title}</h1>
                </div>
                <p className={styles.lead}>{lead}</p>
                {children}
            </div>
        </header>
    );
}
