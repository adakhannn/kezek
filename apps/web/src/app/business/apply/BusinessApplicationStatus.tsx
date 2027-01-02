'use client';

import { categoryName } from '@shared-client/categoryNames';
import { fillText } from '@shared-client/fillText';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { ApplicationHeading } from './ApplicationHeading';
import {
    BusinessApplicationForm,
    type BusinessApplicationInitialValues,
    type BusinessCategoryOption,
} from './BusinessApplicationForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { SkeletonText } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/** GET /api/business-applications: the applicant's latest application (docs/api/BUSINESS_WORKFLOWS.md). */
export type MyBusinessApplication = {
    id: string;
    status: 'pending' | 'approved' | 'rejected';
    created_at: string;
    reviewed_at: string | null;
    business_name: string;
    category: string | null;
    rejection_reason: string | null;
    business: { id: string; slug: string | null } | null;
};

type LoadState =
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'loaded'; application: MyBusinessApplication | null };

async function readMyBusinessApplication(): Promise<LoadState> {
    try {
        const response = await fetch('/api/business-applications', { cache: 'no-store' });
        const payload = (await response.json()) as { ok?: boolean; application?: MyBusinessApplication | null };
        return response.ok && payload.ok ? { kind: 'loaded', application: payload.application ?? null } : { kind: 'error' };
    } catch {
        return { kind: 'error' };
    }
}

const CARD = 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5';

/**
 * /business/apply for a signed-in person: their latest application, or the form when there is none (or on «Подать новую
 * заявку» after a rejection, on «Подключить ещё один бизнес» after an approval). The page has one title, and it says what is true now. The app's BusinessApplyScreen shows the same states.
 */
export function BusinessApplicationFlow({
    categories,
    initialValues,
    initialApplication,
    telegramReady = false,
    formFooter,
}: {
    categories: BusinessCategoryOption[];
    initialValues: BusinessApplicationInitialValues;
    /** Read on the server; undefined = it was not read there. */
    initialApplication?: MyBusinessApplication | null;
    /** The decision reaches this account in Telegram. */
    telegramReady?: boolean;
    formFooter?: ReactNode;
}) {
    const { t } = useLanguage();
    const router = useRouter();
    const [state, setState] = useState<LoadState>(() => (
        initialApplication === undefined ? { kind: 'loading' } : { kind: 'loaded', application: initialApplication }
    ));
    const [reapplying, setReapplying] = useState(false);
    const [justSent, setJustSent] = useState(false);
    const heading = useRef<HTMLHeadingElement>(null);
    const status = state.kind === 'loaded' ? state.application?.status ?? null : null;

    useEffect(() => {
        if (initialApplication !== undefined) return undefined;
        let active = true;
        void readMyBusinessApplication().then((next) => {
            if (active) setState(next);
        });
        return () => {
            active = false;
        };
    }, [initialApplication]);

    // The decision is made elsewhere: whoever comes back to this page while waiting sees it at once.
    useEffect(() => {
        if (status !== 'pending') return undefined;
        let active = true;
        const onReturn = () => {
            if (document.visibilityState !== 'visible') return;
            void readMyBusinessApplication().then((next) => {
                if (!active || next.kind !== 'loaded' || !next.application || next.application.status === 'pending') return;
                setJustSent(false);
                setState(next);
                router.refresh(); // the header now has the business
            });
        };
        document.addEventListener('visibilitychange', onReturn);
        return () => {
            active = false;
            document.removeEventListener('visibilitychange', onReturn);
        };
    }, [router, status]);

    // The button was at the bottom of a long form: the answer starts at the top.
    useEffect(() => {
        if (justSent) heading.current?.focus();
    }, [justSent]);

    const reload = useCallback(() => {
        setState({ kind: 'loading' });
        void readMyBusinessApplication().then(setState);
    }, []);

    if (state.kind === 'loading') {
        return (
            <div className={CARD} aria-busy="true" aria-label={t('business.apply.status.loading')}>
                <SkeletonText lines={4} />
            </div>
        );
    }

    if (state.kind === 'error') {
        return (
            <AlertBanner
                variant="danger"
                message={t('business.apply.status.loadError')}
                action={(
                    <Button type="button" size="sm" variant="outline" onClick={reload}>
                        {t('business.apply.status.retry')}
                    </Button>
                )}
            />
        );
    }

    const application = state.application;
    if (!application || (application.status !== 'pending' && reapplying)) {
        return (
            <div className="space-y-6">
                <ApplicationHeading title={t('business.apply.page.title')} text={t('business.apply.page.authenticatedDescription')} />
                <BusinessApplicationForm
                    categories={categories}
                    initialValues={application?.status === 'rejected'
                        ? { ...initialValues, business_name: application.business_name, category: application.category }
                        : initialValues}
                    onSent={(sent) => {
                        setReapplying(false);
                        setJustSent(true);
                        setState({
                            kind: 'loaded',
                            application: {
                                id: sent.id ?? '',
                                status: 'pending',
                                created_at: new Date().toISOString(),
                                reviewed_at: null,
                                business_name: sent.business_name,
                                category: sent.category,
                                rejection_reason: null,
                                business: null,
                            },
                        });
                        router.refresh(); // the profile may have got its name
                    }}
                />
                <div className="space-y-1">
                    <p className="text-center text-sm text-[var(--text-secondary)]">
                        {t('business.apply.existing.prefix')}{' '}
                        <Link
                            href="/business/owner-apply"
                            className="inline-flex min-h-11 items-center font-semibold text-[var(--accent-text)] underline-offset-4 hover:underline"
                        >
                            {t('business.apply.existing.link')}
                        </Link>
                    </p>
                    {formFooter}
                </div>
            </div>
        );
    }

    const about = <ApplicationSummary application={application} categories={categories} />;
    if (application.status === 'approved') {
        return (
            <div className="space-y-6" data-testid="application-status-approved">
                <ApplicationHeading
                    headingRef={heading}
                    title={t('business.apply.status.approved.title')}
                    text={fillText(t('business.apply.status.approved.description'), { business: application.business_name })}
                />
                <Link href="/dashboard" className={buttonStyles({ size: 'lg', fullWidth: true })}>
                    {t('business.apply.status.approved.open')}
                </Link>
                <Button type="button" size="lg" variant="outline" fullWidth onClick={() => setReapplying(true)}>
                    {t('business.apply.status.approved.another')}
                </Button>
            </div>
        );
    }
    if (application.status === 'rejected') {
        return (
            <div className="space-y-6" data-testid="application-status-rejected">
                <ApplicationHeading
                    headingRef={heading}
                    title={t('business.apply.status.rejected.title')}
                    text={t('business.apply.status.rejected.description')}
                />
                {application.rejection_reason ? (
                    <p className={`${CARD} whitespace-pre-line text-[var(--text-primary)]`}>
                        {t('business.apply.status.rejected.reason').replace('{reason}', () => application.rejection_reason ?? '')}
                    </p>
                ) : null}
                {about}
                <Button type="button" size="lg" fullWidth onClick={() => setReapplying(true)}>
                    {t('business.apply.status.rejected.retry')}
                </Button>
            </div>
        );
    }
    return (
        <div className="space-y-6" data-testid="application-status-pending">
            <ApplicationHeading
                headingRef={heading}
                title={t(justSent ? 'business.apply.success.title' : 'business.apply.status.pending.title')}
                text={t('business.apply.status.pending.next')}
            />
            {about}
            {telegramReady ? (
                <p className="text-center text-sm text-[var(--text-secondary)]">{t('business.apply.status.pending.telegramReady')}</p>
            ) : (
                <section className={CARD}>
                    <h2 className="font-semibold text-[var(--text-primary)]">{t('business.apply.status.pending.telegramTitle')}</h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('business.apply.status.pending.telegram')}</p>
                    <Link href="/cabinet/profile#telegram-connection" className={buttonStyles({ variant: 'outline', fullWidth: true, className: 'mt-4' })}>
                        {t('notifications.telegram.connectFull', 'Подключить Telegram')}
                    </Link>
                </section>
            )}
            <section className={CARD}>
                <h2 className="font-semibold text-[var(--text-primary)]">{t('business.apply.prepare.title')}</h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
                    <li>{t('business.apply.prepare.branch')}</li>
                    <li>{t('business.apply.prepare.services')}</li>
                    <li>{t('business.apply.prepare.masters')}</li>
                </ul>
            </section>
        </div>
    );
}

/** «Салон Гульмира · Барбершоп · Отправлена 26 декабря 2026 г.» */
function ApplicationSummary({ application, categories }: { application: MyBusinessApplication; categories: BusinessCategoryOption[] }) {
    const { t, locale } = useLanguage();
    const listed = categories.find(({ slug }) => slug === application.category);
    const sentAt = formatLocalizedDate(new Date(application.created_at), locale, { day: 'numeric', month: 'long', year: 'numeric' });
    return (
        <p className="text-center text-sm text-[var(--text-secondary)]">
            {[
                application.business_name,
                application.category ? categoryName(application.category, listed?.name, locale) : null,
                t('business.apply.status.pending.sentAt').replace('{date}', sentAt),
            ].filter(Boolean).join(' · ')}
        </p>
    );
}
