import { refuseUnlessSuperAdmin } from '../_components/superAdminOnly';

import { ApplicationStatusButton } from './ApplicationStatusButton';

import { getServerLocale, getT, type I18nKey } from '@/app/_components/i18n/server';
import { AdminPhoneLinks } from '@/components/admin/AdminPhoneLinks';
import { ApplicationReviewHistory } from '@/components/admin/ApplicationReviewHistory';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { readAdminBusinessApplications } from '@/lib/adminPanelReadService';
import { canModerateBusinessRegistrationApplication } from '@/lib/businessApplicationStatus';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';

type BusinessRegistrationApplication = {
    id: string;
    contact_name: string | null;
    phone: string | null;
    email: string | null;
    business_name: string | null;
    category: string | null;
    comment: string | null;
    status: string | null;
    applicant_user_id: string | null;
    created_at: string;
    created_business_id: string | null;
    directory_links: Record<string, string | null> | null;
    prior_submission_count: number;
    risk_flags: string[];
};

export default async function BusinessApplicationsPage() {
    const refusal = await refuseUnlessSuperAdmin('/admin/business-applications');
    if (refusal) return refusal;

    const locale = await getServerLocale();
    const t = getT(locale);
    const result = await readAdminBusinessApplications(createSupabaseAdminClient());

    if (!result.ok && result.error === 'load') return <div className="text-red-600">{t('admin.businessApplications.error.load')}: {result.message}</div>;
    if (!result.ok) return <div className="text-red-600">{t('admin.businessApplications.error.categories')}: {result.message}</div>;

    const applications: BusinessRegistrationApplication[] = result.applications;
    const categoryNames = new Map<string, string>(Object.entries(result.categoryNames));

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-3xl font-bold">{t('admin.businessApplications.title')}</h1>
                <p className="mt-1 text-gray-500">{t('admin.businessApplications.subtitle')}</p>
            </div>

            <Card variant="outlined" padding="md">
                <div className="mb-4">
                    <h2 className="font-semibold text-[var(--text-primary)]">{t('admin.businessApplications.actions.title')}</h2>
                    <p className="mt-1 text-sm text-[var(--text-muted)]">{t('admin.businessApplications.actions.subtitle')}</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <ActionExplanation
                        step="1"
                        title={t('admin.businessApplications.actions.approve.title')}
                        description={t('admin.businessApplications.actions.approve.description')}
                        tone="success"
                    />
                    <ActionExplanation
                        step="2"
                        title={t('admin.businessApplications.actions.reject.title')}
                        description={t('admin.businessApplications.actions.reject.description')}
                    />
                    <ActionExplanation
                        step="3"
                        title={t('admin.businessApplications.actions.block.title')}
                        description={t('admin.businessApplications.actions.block.description')}
                        tone="danger"
                    />
                </div>
            </Card>

            <div className="grid gap-4">
                {((applications ?? []) as BusinessRegistrationApplication[]).map((application) => {
                    const rawCategory = application.category?.trim() ?? '';
                    const knownCategoryName = rawCategory ? categoryNames.get(rawCategory.toLowerCase()) : null;
                    const isProposedCategory = Boolean(rawCategory && !knownCategoryName);
                    const canModerate = canModerateBusinessRegistrationApplication(application.status);

                    return (
                        <Card key={application.id} variant="outlined" padding="md" className="space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="text-lg font-semibold">{application.business_name}</h2>
                                <p className="text-sm text-gray-500">
                                    {knownCategoryName || rawCategory || t('admin.businessApplications.categoryMissing')}
                                </p>
                                {isProposedCategory ? (
                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                        <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                                            {t('admin.businessApplications.proposedCategory')}
                                        </span>
                                        <Link
                                            href={`/admin/categories/new?name=${encodeURIComponent(rawCategory)}`}
                                            className="text-xs font-medium text-[var(--accent-primary)] underline underline-offset-2"
                                        >
                                            {t('admin.businessApplications.createCategory')}
                                        </Link>
                                    </div>
                                ) : null}
                            </div>
                            <span className="rounded-full bg-[var(--surface-emphasis)] px-3 py-1 text-xs font-medium">
                                {getApplicationStatusLabel(application.status, t)}
                            </span>
                        </div>

                        <div className="grid gap-2 text-sm sm:grid-cols-2">
                            {application.contact_name || application.phone ? (
                                <>
                                    <p><b>{t('admin.businessApplications.contact')}:</b> {application.contact_name}</p>
                                    <p><b>{t('admin.businessApplications.phone')}:</b> <AdminPhoneLinks phone={application.phone} /></p>
                                </>
                            ) : <p className="text-[var(--text-secondary)]">{t('admin.businessApplications.contactsErased')}</p>}
                            {application.email ? <p><b>Email:</b> {application.email}</p> : null}
                            <p>
                                <b>{t('admin.businessApplications.account')}:</b>{' '}
                                {application.applicant_user_id
                                    ? t('admin.businessApplications.account.authenticated')
                                    : t('admin.businessApplications.account.guest')}
                            </p>
                        </div>

                        {application.comment ? <p className="rounded-lg bg-[var(--surface-emphasis)] p-3 text-sm">{application.comment}</p> : null}

                        {application.directory_links && Object.values(application.directory_links).some(Boolean) ? (
                            <div className="flex flex-wrap gap-2 text-sm">
                                {([
                                    ['instagram', 'Instagram'],
                                    ['two_gis', t('admin.catalog.directory.twoGis', '2ГИС')],
                                    ['google_maps', t('admin.businessApplications.googleMaps')],
                                    ['yandex_maps', t('admin.businessApplications.yandexMaps')],
                                ] as const).map(([key, label]) => application.directory_links?.[key] ? (
                                    <a key={key} href={application.directory_links[key] ?? '#'} target="_blank" rel="noreferrer" className="text-[var(--accent-primary)] underline">
                                        {label}
                                    </a>
                                ) : null)}
                            </div>
                        ) : null}

                        <p className="text-xs text-gray-500">
                            {formatLocalizedDate(new Date(application.created_at), locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bishkek' })}
                        </p>

                        <ApplicationReviewHistory count={application.prior_submission_count} flags={application.risk_flags ?? []} t={t} />

                        {application.created_business_id ? (
                            <Link
                                href={`/admin/businesses/${application.created_business_id}`}
                                className="inline-flex w-fit items-center rounded-lg border border-emerald-500/40 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/30"
                            >
                                {t('admin.businessApplications.openBusiness')}
                            </Link>
                        ) : null}

                        {canModerate ? (
                            <div className="flex flex-wrap gap-2">
                                <ApplicationStatusButton
                                    id={application.id}
                                    status="approved"
                                    label={t('admin.businessApplications.button.approve')}
                                    disabled={isProposedCategory}
                                    variant="primary"
                                />
                                <ApplicationStatusButton
                                    id={application.id}
                                    status="rejected"
                                    label={t('admin.businessApplications.button.reject')}
                                />
                                <ApplicationStatusButton
                                    id={application.id}
                                    status="rejected"
                                    label={t('admin.businessApplications.button.rejectBlock')}
                                    blockDays={30}
                                    variant="danger"
                                />
                            </div>
                        ) : null}
                        {canModerate && isProposedCategory ? (
                            <p className="text-xs text-amber-700 dark:text-amber-300">
                                {t('admin.businessApplications.approvalBlockedByCategory')}
                            </p>
                        ) : null}
                        </Card>
                    );
                })}

                {!applications?.length ? <Card padding="lg">{t('admin.businessApplications.empty')}</Card> : null}
            </div>
        </div>
    );
}

function ActionExplanation({
    step,
    title,
    description,
    tone = 'neutral',
}: {
    step: string;
    title: string;
    description: string;
    tone?: 'neutral' | 'success' | 'danger';
}) {
    const toneClasses = {
        neutral: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
        success: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        danger: 'bg-red-500/15 text-red-700 dark:text-red-300',
    };

    return (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-emphasis)]/55 p-3">
            <div className="flex items-start gap-3">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${toneClasses[tone]}`}>
                    {step}
                </span>
                <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
                    <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">{description}</p>
                </div>
            </div>
        </div>
    );
}

function getApplicationStatusLabel(
    status: string | null,
    t: <K extends I18nKey>(key: K, fallback?: string) => string,
) {
    const keys: Record<string, I18nKey> = {
        new: 'admin.businessApplications.status.new',
        contacted: 'admin.businessApplications.status.contacted',
        approved: 'admin.businessApplications.status.approved',
        rejected: 'admin.businessApplications.status.rejected',
    };
    return status && keys[status] ? t(keys[status]) : status || '—';
}
