import { HELP_ROLES, isHelpRole, type HelpRole, type HelpView } from '@shared-client/help';
import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { HelpAsk, HelpLinks } from '../HelpLinks';
import { HelpText } from '../HelpText';
import { PrintButton } from '../PrintButton';
import { HELP_SHOT, helpShot } from '../shots';

import { getHelp } from '@/app/_components/i18n/help';
import Link from '@/components/ui/IntentLink';
import { getPublicSiteHost, getPublicSiteOrigin } from '@/lib/siteOrigin';

type Props = { params: Promise<{ role: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { role } = await params;
    if (!isHelpRole(role)) return {};
    const help = await getHelp();
    const { title, lead } = help.guide(role);
    return {
        title: help.t('help.meta.guide').replace('{guide}', title),
        description: lead.map(({ text }) => text).join(''),
        alternates: { canonical: `${getPublicSiteOrigin()}/help/${role}` },
    };
}

/** A topic: numbered steps, and the screen they speak about under them on a phone, beside them on a computer, never on paper. */
function Topic({ role, topic, help }: { role: HelpRole; topic: HelpView['topics'][number]; help: Awaited<ReturnType<typeof getHelp>> }) {
    const { locale, t } = help;
    const shot = helpShot(role, topic.id, locale);
    return (
        <section id={topic.id} aria-labelledby={`${topic.id}-title`} className="scroll-mt-20 break-inside-avoid">
            <div className={shot ? 'md:grid md:grid-cols-[minmax(0,1fr)_17.5rem] md:gap-8 print:block' : undefined}>
                <div className="min-w-0">
                    <h2 id={`${topic.id}-title`} className="break-words text-[22px] font-semibold leading-7 text-[var(--text-primary)]">{topic.title}</h2>
                    <ol role="list" className="mt-4 space-y-3 print:mt-2 print:space-y-1.5">
                        {topic.steps.map((parts, index) => (
                            <li key={index} className="flex gap-3">
                                <span aria-hidden="true" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-sm font-semibold text-[var(--text-secondary)]">{index + 1}</span>
                                <p className="min-w-0 break-words text-[17px] leading-7 text-[var(--text-primary)] print:text-[15px] print:leading-6"><HelpText parts={parts} locale={locale} /></p>
                            </li>
                        ))}
                    </ol>
                    {topic.note ? (
                        <p className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] px-4 py-3 text-[15px] leading-6 text-[var(--text-secondary)] print:mt-2 print:p-0"><HelpText parts={topic.note} locale={locale} /></p>
                    ) : null}
                    {topic.more ? (
                        <Link href={`/help/${topic.more}`} className="mt-2 inline-flex min-h-11 items-center font-medium text-[var(--accent-text)] hover:underline print:hidden">
                            {t('help.more').replace('{guide}', help.titleOf(topic.more))}
                        </Link>
                    ) : null}
                </div>
                {shot ? (
                    // eslint-disable-next-line @next/next/no-img-element -- ready-made WebP files: the paid image optimizer has nothing to do
                    <img
                        src={shot}
                        alt={t('help.shot').replace('{topic}', topic.title)}
                        width={HELP_SHOT.width}
                        height={HELP_SHOT.height}
                        loading="lazy"
                        decoding="async"
                        className="mt-5 h-auto w-full max-w-[22rem] rounded-[var(--radius-sheet)] border border-[var(--border-default)] bg-[var(--surface-card)] md:mt-0 print:hidden"
                    />
                ) : null}
            </div>
        </section>
    );
}

/** One guide: its contents, then the topics with numbered steps. Prints as a plain sheet that says where it comes from. */
export default async function HelpGuidePage({ params }: Props) {
    const { role } = await params;
    if (!isHelpRole(role)) notFound();
    const help = await getHelp();
    const { locale, t } = help;
    const guide = help.guide(role);
    return (
        <div className="mx-auto max-w-[48rem] px-4 py-6 sm:px-6 sm:py-10 print:max-w-none print:p-0" data-testid="help-guide">
            <p className="hidden text-sm text-[var(--text-secondary)] print:block">{`Kelchi · ${getPublicSiteHost()}/help/${role}`}</p>
            <Link href="/help" className="inline-flex min-h-11 items-center gap-2 text-[var(--accent-text)] hover:underline print:hidden">
                <ArrowLeft aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
                {t('help.title')}
            </Link>
            <header className="mt-2">
                <h1 className="break-words text-[28px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)] sm:text-4xl">{guide.title}</h1>
                <p className="mt-2 text-[17px] leading-relaxed text-[var(--text-secondary)]"><HelpText parts={guide.lead} locale={locale} /></p>
                <div className="mt-4 print:hidden"><PrintButton label={t('help.print')} /></div>
            </header>

            <nav aria-labelledby="help-contents" className="mt-6 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 sm:px-5 print:hidden">
                <h2 id="help-contents" className="py-1 text-[13px] font-semibold text-[var(--text-secondary)]">{t('help.contents')}</h2>
                <ul className="grid gap-x-6 sm:grid-cols-2">
                    {guide.topics.map(({ id, title }) => (
                        <li key={id}>
                            <a href={`#${id}`} className="flex min-h-11 items-center text-[15px] font-medium text-[var(--accent-text)] hover:underline">{title}</a>
                        </li>
                    ))}
                </ul>
            </nav>

            <div className="mt-8 space-y-10 print:mt-4 print:space-y-5">
                {guide.topics.map((topic) => <Topic key={topic.id} role={role} topic={topic} help={help} />)}
            </div>

            <div className="mt-12 space-y-8 print:hidden">
                <HelpAsk help={help} />
                <section aria-labelledby="help-others" className="space-y-3">
                    <h2 id="help-others" className="text-xl font-semibold text-[var(--text-primary)]">{t('help.others')}</h2>
                    <HelpLinks help={help} roles={HELP_ROLES.filter((other) => other !== role)} />
                </section>
            </div>
        </div>
    );
}
