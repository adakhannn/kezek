import { HELP_ROLES, helpSlides, isHelpRole, type HelpRole, type HelpTopicView, type HelpView } from '@shared-client/help';
import { ArrowLeft, ChevronDown, Download, Lightbulb } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { HelpFront } from '../HelpFront';
import { HelpAsk, HelpLinks } from '../HelpLinks';
import { HelpGives, HelpPlan } from '../HelpPoints';
import { HelpText } from '../HelpText';
import { PrintButton } from '../PrintButton';
import styles from '../help.module.css';
import { HELP_SHOT, helpShot } from '../shots';

import { getHelp } from '@/app/_components/i18n/help';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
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

type Help = Awaited<ReturnType<typeof getHelp>>;

/** A topic: numbered steps, and the phone they speak about under them on a small screen, beside them on a wide one, never on paper. */
function Topic({ role, topic, help }: { role: HelpRole; topic: HelpTopicView; help: Help }) {
    const { locale, t } = help;
    const shot = helpShot(role, topic.id, locale);
    return (
        <section id={topic.id} aria-labelledby={`${topic.id}-title`} className="scroll-mt-20 break-inside-avoid rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 sm:p-7 print:border-0 print:p-0">
            <div className={shot ? 'md:grid md:grid-cols-[minmax(0,1fr)_17rem] md:gap-8 print:block' : undefined}>
                <div className="min-w-0">
                    <h3 id={`${topic.id}-title`} className="break-words text-2xl font-bold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] print:text-lg">{topic.title}</h3>
                    <ol role="list" className="mt-5 space-y-4 print:mt-2 print:space-y-1.5">
                        {topic.steps.map((parts, index) => (
                            <li key={index} className="flex gap-3.5">
                                <span aria-hidden="true" className={styles.number}>{index + 1}</span>
                                <p className="min-w-0 break-words pt-1 text-[17px] leading-7 text-[var(--text-primary)] print:pt-0 print:text-[15px] print:leading-6"><HelpText parts={parts} locale={locale} /></p>
                            </li>
                        ))}
                    </ol>
                    {topic.note ? (
                        <div className={`${styles.note} mt-5 print:mt-2`}>
                            <Lightbulb aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 print:hidden" strokeWidth={2} />
                            <p className="min-w-0 break-words"><HelpText parts={topic.note} locale={locale} /></p>
                        </div>
                    ) : null}
                    {topic.more ? (
                        <Link href={`/help/${topic.more}`} className="mt-3 inline-flex min-h-11 items-center font-semibold text-[var(--free)] hover:underline print:hidden">
                            {t('help.more').replace('{guide}', help.titleOf(topic.more))}
                        </Link>
                    ) : null}
                </div>
                {shot ? (
                    <div className={`${styles.stage} mt-6 self-start md:mt-0`}>
                        <div className={styles.phone}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- ready-made WebP files: the paid image optimizer has nothing to do */}
                            <img
                                src={shot}
                                alt={t('help.shot').replace('{topic}', topic.title)}
                                width={HELP_SHOT.width}
                                height={HELP_SHOT.height}
                                loading="lazy"
                                decoding="async"
                            />
                        </div>
                    </div>
                ) : null}
            </div>
        </section>
    );
}

const TOPIC_LINK = 'flex min-h-11 items-center break-words py-1 text-base leading-[22px] text-[var(--text-primary)] hover:text-[var(--free)] hover:underline';

/** The contents on a phone: a chapter unfolds into its topics. On a computer they stand at the side all the time. */
function Contents({ guide, label }: { guide: HelpView; label: string }) {
    return (
        <nav aria-label={label} className="print:hidden">
            <div className="space-y-2.5 lg:hidden">
                {guide.chapters.map(({ id, title, topics }) => (
                    <details key={id} className={`${styles.fold} rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)]`}>
                        <summary className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 text-lg font-semibold text-[var(--text-primary)]">
                            <span className="min-w-0 flex-1">{title}</span>
                            <span className="text-base font-normal text-[var(--text-secondary)]">{topics.length}</span>
                            <ChevronDown aria-hidden="true" className={`${styles.arrow} h-5 w-5 shrink-0 text-[var(--text-muted)]`} strokeWidth={2} />
                        </summary>
                        <ul role="list" className="px-4 pb-3">
                            {topics.map((topic) => <li key={topic.id}><a href={`#${topic.id}`} className={TOPIC_LINK}>{topic.title}</a></li>)}
                        </ul>
                    </details>
                ))}
            </div>
            <div className="sticky top-20 hidden max-h-[calc(100vh-6rem)] space-y-5 overflow-y-auto pb-4 pr-2 lg:block">
                {guide.chapters.map(({ id, title, topics }) => (
                    <div key={id}>
                        <p className="text-base font-bold text-[var(--text-primary)]">{title}</p>
                        <ul role="list" className="mt-1">
                            {topics.map((topic) => <li key={topic.id}><a href={`#${topic.id}`} className="block break-words py-1.5 text-[15px] leading-5 text-[var(--text-secondary)] hover:text-[var(--free)]">{topic.title}</a></li>)}
                        </ul>
                    </div>
                ))}
            </div>
        </nav>
    );
}

/** One guide, in the look of the presentations: the sign, what it gives, the chapters with numbered steps, where to start. Prints as a plain sheet. */
export default async function HelpGuidePage({ params }: Props) {
    const { role } = await params;
    if (!isHelpRole(role)) notFound();
    const help = await getHelp();
    const { locale, t } = help;
    const guide = help.guide(role);
    const slides = helpSlides(role, locale);
    return (
        <div data-testid="help-guide">
            <p className="hidden text-sm print:block">{`Kelchi · ${getPublicSiteHost()}/help/${role}`}</p>
            <HelpFront
                title={guide.title}
                lead={<HelpText parts={guide.lead} locale={locale} />}
                before={(
                    <Link href="/help" className="inline-flex min-h-11 items-center gap-2 font-medium hover:underline print:hidden">
                        <ArrowLeft aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
                        {t('help.title')}
                    </Link>
                )}
            >
                <div data-facade className="mt-5 flex flex-wrap justify-center gap-3 print:hidden">
                    {slides ? (
                        <a href={slides} download={`Kelchi. ${guide.title}.pdf`} className={buttonStyles({ variant: 'outline', className: 'kz-on-facade' })}>
                            <Download aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
                            {t('help.slides')}
                        </a>
                    ) : null}
                    <PrintButton label={t('help.print')} />
                </div>
            </HelpFront>

            <div className="mx-auto max-w-[72rem] px-4 py-8 sm:px-6 sm:py-12 print:max-w-none print:p-0">
                <HelpGives points={guide.gives} />
                <div className="mt-10 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10 print:mt-4 print:block">
                    <Contents guide={guide} label={t('help.contents')} />
                    <div className="mt-10 min-w-0 space-y-14 lg:mt-0 print:mt-0 print:space-y-6">
                        {guide.chapters.map(({ id, title, topics }) => (
                            <section key={id} aria-labelledby={`chapter-${id}`}>
                                <h2 id={`chapter-${id}`} className={styles.chapter}>{title}</h2>
                                <div className="mt-5 space-y-5 print:mt-2 print:space-y-4">
                                    {topics.map((topic) => <Topic key={topic.id} role={role} topic={topic} help={help} />)}
                                </div>
                            </section>
                        ))}
                        {guide.plan ? <HelpPlan points={guide.plan} /> : null}
                    </div>
                </div>

                <div className="mt-14 space-y-12 print:hidden">
                    <HelpAsk help={help} />
                    <section aria-labelledby="help-others" className="space-y-5">
                        <h2 id="help-others" className="text-2xl font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{t('help.others')}</h2>
                        <HelpLinks help={help} roles={HELP_ROLES.filter((other) => other !== role)} />
                    </section>
                </div>
            </div>
        </div>
    );
}
