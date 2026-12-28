'use client';

import { launchPlan } from '@shared-client/launchSteps';
import { clsx } from 'clsx';

import { launchStepText } from './launchTexts';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { LaunchChecklist } from '@/lib/launchChecklist';

const ROW = 'flex min-h-[52px] items-center gap-3 rounded-[var(--radius-control)] px-3 py-2.5 transition-colors hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const MARK = 'type-label inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full';

/**
 * What is left before clients can book, and later what is only recommended (which rows: launchPlan). While nobody can be booked one step
 * stands open with its button and the others wait in one line each. The app shows the same steps (LaunchChecklistSection).
 */
export function DashboardLaunchChecklist({ checklist, selfStaffAction }: {
    checklist: LaunchChecklist;
    /** «Я тоже работаю мастером», under the step about the masters while it is offered. */
    selfStaffAction?: React.ReactNode;
}) {
    const { t } = useLanguage();
    const { stage, steps, next, done } = launchPlan(checklist);
    if (!stage) return null;
    const setup = stage === 'setup';

    return (
        <section
            aria-labelledby="launch-checklist-title"
            data-testid="launch-checklist"
            data-stage={stage}
            className={clsx(
                'rounded-[var(--radius-card)] border p-4 sm:p-5',
                stage === 'fix'
                    ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-soft)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-card)]',
            )}
        >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="launch-checklist-title" className="type-section-title [color:var(--text-primary)]">
                    {t(setup ? 'dashboard.launch.title' : stage === 'fix' ? 'dashboard.launch.fix.title' : 'dashboard.launch.advice.title')}
                </h2>
                {setup ? (
                    <p className="type-caption [color:var(--text-secondary)]">
                        {t('dashboard.launch.progress').replace('{done}', String(done)).replace('{total}', String(steps.length))}
                    </p>
                ) : null}
            </div>
            {stage === 'advice' ? null : (
                <p className="type-body mt-1 [color:var(--text-secondary)]">{t(setup ? 'dashboard.launch.intro' : 'dashboard.launch.introBookable')}</p>
            )}
            {setup ? (
                <Link href="/help/owner#launch" className="type-label inline-flex min-h-11 items-center [color:var(--accent-text)] hover:underline">{t('dashboard.launch.guide')}</Link>
            ) : null}

            <ol className={clsx('space-y-1', setup ? 'mt-3' : '-mx-3 mt-1')}>
                {steps.map((step, index) => {
                    const { title, hint, action } = launchStepText(step, t);
                    if (setup && step === next) {
                        return (
                            <li key={step.key} data-testid={`launch-step-${step.key}`} data-done="false" aria-current="step"
                                className="flex gap-3 rounded-[var(--radius-control)] border border-[var(--border-strong)] p-3 sm:p-4">
                                <span aria-hidden="true" className={`${MARK} bg-[var(--ink-fill)] text-[var(--on-ink)]`}>{index + 1}</span>
                                <div className="min-w-0 flex-1 space-y-3">
                                    <div>
                                        <h3 className="type-section-title [color:var(--text-primary)]">{title}</h3>
                                        <p className="type-body mt-1 [color:var(--text-secondary)]">{hint}</p>
                                    </div>
                                    <Link href={step.href} className={buttonStyles({ className: 'w-full sm:w-auto' })}>{action}</Link>
                                    {step.key === 'staff' ? selfStaffAction : null}
                                </div>
                            </li>
                        );
                    }
                    return (
                        <li key={step.key} data-testid={`launch-step-${step.key}`} data-done={step.done ? 'true' : 'false'}>
                            <Link href={step.href} className={ROW}>
                                {setup ? (
                                    <span aria-hidden="true" className={clsx(MARK, step.done
                                        ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                                        : 'border border-[var(--border-default)] [color:var(--text-muted)]')}
                                    >
                                        {step.done ? '✓' : index + 1}
                                    </span>
                                ) : null}
                                <span className="min-w-0 flex-1">
                                    <span className={clsx('type-label block', setup ? '[color:var(--text-secondary)]' : '[color:var(--text-primary)]')}>{title}</span>
                                    {step.done ? <span className="sr-only">{t('dashboard.launch.stepDone')}</span> : null}
                                    {setup ? null : <span className="type-caption mt-0.5 block [color:var(--text-secondary)]">{hint}</span>}
                                </span>
                                <span aria-hidden="true" className="shrink-0 [color:var(--text-muted)]">›</span>
                            </Link>
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
