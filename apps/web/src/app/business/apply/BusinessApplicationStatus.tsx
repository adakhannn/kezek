'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import {
    BusinessApplicationForm,
    type BusinessApplicationInitialValues,
    type BusinessCategoryOption,
} from './BusinessApplicationForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SkeletonText } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';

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

const DATE_LOCALES = { ru: 'ru-RU', ky: 'ky-KG', en: 'en-US' } as const;

export async function fetchMyBusinessApplication(): Promise<MyBusinessApplication | null> {
    const response = await fetch('/api/business-applications', { cache: 'no-store' });
    const payload = (await response.json().catch(() => null)) as { ok?: boolean; application?: MyBusinessApplication | null } | null;
    if (!response.ok || !payload?.ok) throw new Error('Application status was not loaded');
    return payload.application ?? null;
}

/**
 * /business/apply for a signed-in user: the status of their latest application, or the form when
 * there is none (or after a rejection, on «Подать новую заявку»). The app's BusinessApplyScreen
 * shows the same states.
 */
export function BusinessApplicationFlow({
    categories,
    initialValues,
}: {
    categories: BusinessCategoryOption[];
    initialValues: BusinessApplicationInitialValues;
}) {
    const { t } = useLanguage();
    const [state, setState] = useState<LoadState>({ kind: 'loading' });
    const [reapplying, setReapplying] = useState(false);
    const [justSubmitted, setJustSubmitted] = useState(false);

    const read = useCallback(() => fetchMyBusinessApplication().then(
        (application): LoadState => ({ kind: 'loaded', application }),
        (): LoadState => ({ kind: 'error' }),
    ), []);

    const load = useCallback(() => {
        setState({ kind: 'loading' });
        void read().then(setState);
    }, [read]);

    useEffect(() => {
        // The first state is already «loading».
        let active = true;
        void read().then((next) => {
            if (active) setState(next);
        });
        return () => {
            active = false;
        };
    }, [read]);

    if (state.kind === 'loading') {
        return (
            <Card tone="client" variant="elevated" padding="lg" aria-busy="true" aria-label={t('business.apply.status.loading')}>
                <SkeletonText lines={4} />
            </Card>
        );
    }

    if (state.kind === 'error') {
        return (
            <AlertBanner
                variant="danger"
                message={t('business.apply.status.loadError')}
                action={(
                    <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
                        {t('business.apply.status.retry')}
                    </Button>
                )}
            />
        );
    }

    const application = state.application;
    if (!application || (application.status === 'rejected' && reapplying)) {
        return (
            <div className="space-y-4">
                <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-sm text-[var(--text-secondary)]">
                    <span>{t('business.apply.existing.prefix')}</span>{' '}
                    <Link
                        href="/business/owner-apply"
                        className="font-semibold text-[var(--accent-primary)] hover:underline"
                    >
                        {t('business.apply.existing.link')}
                    </Link>
                </div>
                <BusinessApplicationForm
                    categories={categories}
                    initialValues={initialValues}
                    onSubmitted={() => {
                        setReapplying(false);
                        setJustSubmitted(true);
                        void load();
                    }}
                />
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {justSubmitted ? (
                <AlertBanner
                    variant="success"
                    title={t('business.apply.success.title')}
                    message={t('business.apply.success.message')}
                    onClose={() => setJustSubmitted(false)}
                />
            ) : null}
            <ApplicationStatusCard
                application={application}
                categories={categories}
                onReapply={() => setReapplying(true)}
            />
        </div>
    );
}

function ApplicationStatusCard({
    application,
    categories,
    onReapply,
}: {
    application: MyBusinessApplication;
    categories: BusinessCategoryOption[];
    onReapply: () => void;
}) {
    const { t, locale } = useLanguage();
    const categoryName = application.category
        ? categories.find((category) => category.slug === application.category)?.name ?? application.category
        : null;
    const sentAt = new Date(application.created_at).toLocaleDateString(DATE_LOCALES[locale] ?? 'ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });

    const details = (
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <div>
                <dt className="text-[var(--text-muted)]">{t('business.apply.status.business')}</dt>
                <dd className="font-medium text-[var(--text-primary)]">{application.business_name}</dd>
            </div>
            {categoryName ? (
                <div>
                    <dt className="text-[var(--text-muted)]">{t('business.apply.status.category')}</dt>
                    <dd className="font-medium text-[var(--text-primary)]">{categoryName}</dd>
                </div>
            ) : null}
        </dl>
    );

    if (application.status === 'approved') {
        return (
            <Card tone="client" variant="elevated" padding="lg" data-testid="application-status-approved">
                <h2 className="text-xl font-semibold text-[var(--text-primary)]">{t('business.apply.status.approved.title')}</h2>
                <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
                    {t('business.apply.status.approved.description').replace('{business}', application.business_name)}
                </p>
                {details}
                <Link href="/dashboard" className={`${buttonStyles({ fullWidth: true })} mt-6`}>
                    {t('business.apply.status.approved.open')}
                </Link>
            </Card>
        );
    }

    if (application.status === 'rejected') {
        return (
            <Card tone="client" variant="elevated" padding="lg" data-testid="application-status-rejected">
                <h2 className="text-xl font-semibold text-[var(--text-primary)]">{t('business.apply.status.rejected.title')}</h2>
                {application.rejection_reason ? (
                    <p className="mt-3 whitespace-pre-line rounded-xl bg-[var(--surface-emphasis)] p-3 text-sm text-[var(--text-primary)]">
                        {t('business.apply.status.rejected.reason').replace('{reason}', application.rejection_reason)}
                    </p>
                ) : null}
                <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">{t('business.apply.status.rejected.description')}</p>
                {details}
                <Button type="button" fullWidth className="mt-6" onClick={onReapply}>
                    {t('business.apply.status.rejected.retry')}
                </Button>
            </Card>
        );
    }

    return (
        <Card tone="client" variant="elevated" padding="lg" data-testid="application-status-pending">
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">{t('business.apply.status.pending.title')}</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">{t('business.apply.status.pending.sentAt').replace('{date}', sentAt)}</p>
            <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">{t('business.apply.status.pending.next')}</p>
            {details}
            <p className="type-caption mt-4 text-[var(--text-muted)]">{t('business.apply.status.pending.formHidden')}</p>
        </Card>
    );
}
