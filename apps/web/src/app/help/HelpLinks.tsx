import type { HelpPart, HelpRole } from '@shared-client/help';
import { CalendarCheck, ChevronRight, ClipboardList, type LucideIcon, Store, Tablet, UserRound } from 'lucide-react';

import { HelpText } from './HelpText';
import styles from './help.module.css';

import type { getHelp } from '@/app/_components/i18n/help';
import Link from '@/components/ui/IntentLink';
import { SUPPORT_WHATSAPP_URL } from '@/lib/support';

type Help = Awaited<ReturnType<typeof getHelp>>;

const ICONS: Record<HelpRole, LucideIcon> = { client: CalendarCheck, master: UserRound, administrator: ClipboardList, owner: Store, reception: Tablet };

/** The guides as cards: who it is for and what is inside. */
export function HelpLinks({ help, roles }: { help: Help; roles: readonly HelpRole[] }) {
    return (
        <ul role="list" className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {roles.map((role) => {
                const Icon = ICONS[role];
                const { title, lead }: { title: string; lead: HelpPart[] } = help.guide(role);
                return (
                    <li key={role} className="sm:last:odd:col-span-2">
                        <Link
                            href={`/help/${role}`}
                            data-testid={`help-${role}`}
                            className="kz-select flex h-full items-center gap-4 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 hover:border-[var(--free)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:p-5"
                        >
                            <span aria-hidden="true" className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--facade)] text-[var(--facade-text)]"><Icon className="h-7 w-7" strokeWidth={1.8} /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-xl font-semibold leading-6 tracking-[-0.01em] text-[var(--text-primary)]">{title}</span>
                                <span className="mt-1 block text-base leading-[22px] text-[var(--text-secondary)]"><HelpText parts={lead} locale={help.locale} /></span>
                            </span>
                            <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.8} />
                        </Link>
                    </li>
                );
            })}
        </ul>
    );
}

/** Whom to ask when the guide did not help. */
export function HelpAsk({ help }: { help: Help }) {
    return (
        <section aria-labelledby="help-ask" className={styles.closing}>
            <h2 id="help-ask" className="text-3xl font-bold tracking-[-0.02em]">{help.t('help.ask.title')}</h2>
            <p className="mt-2 text-lg">{help.t('help.ask.text')}</p>
            <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={`${styles.write} mt-5`}>
                {help.t('help.ask.button')}
            </a>
        </section>
    );
}
