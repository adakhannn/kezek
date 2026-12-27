import type { HelpPart, HelpRole } from '@shared-client/help';
import { CalendarCheck, ChevronRight, ClipboardList, type LucideIcon, Store, Tablet, UserRound } from 'lucide-react';

import { HelpText } from './HelpText';

import type { getHelp } from '@/app/_components/i18n/help';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { SUPPORT_WHATSAPP_URL } from '@/lib/support';

type Help = Awaited<ReturnType<typeof getHelp>>;

const ICONS: Record<HelpRole, LucideIcon> = { client: CalendarCheck, master: UserRound, administrator: ClipboardList, owner: Store, reception: Tablet };

/** The guides as rows: who it is for and what is inside. */
export function HelpLinks({ help, roles }: { help: Help; roles: readonly HelpRole[] }) {
    return (
        <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
            {roles.map((role) => {
                const Icon = ICONS[role];
                const { title, lead }: { title: string; lead: HelpPart[] } = help.guide(role);
                return (
                    <li key={role}>
                        <Link
                            href={`/help/${role}`}
                            data-testid={`help-${role}`}
                            className="kz-select flex items-center gap-4 px-4 py-4 hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] sm:px-5"
                        >
                            <Icon aria-hidden="true" className="h-6 w-6 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                            <span className="min-w-0 flex-1">
                                <span className="block text-[17px] font-semibold leading-6 text-[var(--text-primary)]">{title}</span>
                                <span className="mt-0.5 block text-[15px] leading-[21px] text-[var(--text-secondary)]"><HelpText parts={lead} locale={help.locale} /></span>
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
        <section aria-labelledby="help-ask">
            <h2 id="help-ask" className="text-xl font-semibold text-[var(--text-primary)]">{help.t('help.ask.title')}</h2>
            <p className="mt-1 text-[17px] text-[var(--text-secondary)]">{help.t('help.ask.text')}</p>
            <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: 'outline', className: 'mt-4' })}>
                {help.t('help.ask.button')}
            </a>
        </section>
    );
}
