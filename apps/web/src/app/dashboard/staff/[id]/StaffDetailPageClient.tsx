'use client';

import { DEFAULT_PERCENT_MASTER } from '@core-domain/finance/defaults';
import { readablePhone } from '@shared-client/phoneInput';
import { formatVisitDate } from '@shared-client/visitFormat';
import { type ReactNode, useState } from 'react';

import { RestoreStaffButton } from '../RestoreStaffButton';
import { StaffAccess } from '../StaffAccess';
import StaffForm from '../StaffForm';
import { StaffPageHead } from '../StaffPageHead';

import DangerActions from './DangerActions';
import StaffServicesEditor from './StaffServicesEditor';
import TransferStaffDialog from './TransferStaffDialog';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { StaffAccess as Access } from '@/lib/dashboardStaffReadService';

type Branch = { id: string; name: string; is_active: boolean };
type StaffData = {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    branch_id: string;
    is_active: boolean;
    percent_master: number | null;
    percent_salon: number | null;
    hourly_rate: number | null;
};
type Review = {
    id: string;
    rating: number;
    comment: string | null;
    created_at: string;
    booking_id: string;
    service_name: string | null;
    start_at: string;
    end_at: string;
    client_name: string | null;
    client_phone: string | null;
};
type RatingWeights = {
    reviews: number;
    productivity: number;
    loyalty: number;
    discipline: number;
    windowDays: number;
};

/** So many reviews are on the page at once; the rest open with a tap. */
const REVIEWS_SHOWN = 5;

function ratingAdvice(score: number | null): string {
    if (score === null) return 'staff.rating.advice.noScore';
    if (score < 60) return 'staff.rating.advice.low';
    return score < 80 ? 'staff.rating.advice.medium' : 'staff.rating.advice.high';
}

/** The card of a master in the order it is needed: can they be booked, how do they get in, the details, the work, the dismissal. */
export default function StaffDetailPageClient({ staff, branches, reviews, ratingScore, ratingWeights, walkIn, hasSchedule = null, access, bizName = null, qr }: {
    staff: StaffData;
    branches: Branch[];
    reviews: Review[];
    ratingScore?: number | null;
    ratingWeights?: RatingWeights | null;
    /** The live queue is on: whether this master takes it. */
    walkIn?: { accepts: boolean } | null;
    /** False: no working hours, nobody can book this master. Null: could not be read. */
    hasSchedule?: boolean | null;
    access: Access;
    bizName?: string | null;
    /** «Показать QR»: the code that leads a client to this master. */
    qr?: ReactNode;
}) {
    const { t } = useLanguage();
    const financeIsOff = useDashboardSections()?.finance === 'off';
    const activeBranches = branches.filter((branch) => branch.is_active);
    const branch = branches.find(({ id }) => id === staff.branch_id);
    const score = typeof ratingScore === 'number' ? ratingScore : null;
    const page = `/dashboard/staff/${staff.id}`;
    const other = buttonStyles({ variant: 'outline' });

    return (
        <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
            <StaffPageHead
                back={{ href: '/dashboard/staff', label: t('staff.title') }}
                title={staff.full_name}
                note={[branch?.name ?? t('staff.card.branchNotSet'), readablePhone(staff.phone)].filter(Boolean).join(' · ')}
            >
                <Link href={`${page}/schedule`} className={other}>{t('staff.detail.nav.schedule')}</Link>
                <Link href={`${page}/slots`} className={other}>{t('staff.detail.nav.slots')}</Link>
                {financeIsOff ? null : <Link href={`${page}/finance`} className={other}>{t('staff.detail.nav.finance')}</Link>}
                {staff.is_active && hasSchedule !== false ? <Link href={`/dashboard/share?for=${staff.id}`} className={other}>{t('share.openMaster')}</Link> : null}
                {staff.is_active && hasSchedule !== false ? qr : null}
                {activeBranches.length > 1 ? (
                    <TransferStaffDialog staffId={staff.id} currentBranchId={staff.branch_id} branches={activeBranches.map(({ id, name }) => ({ id, name }))} />
                ) : null}
            </StaffPageHead>

            {staff.is_active ? null : (
                <AlertBanner variant="info" title={t('staff.detail.hidden.title')} message={t('staff.detail.hidden.text')} action={<RestoreStaffButton id={staff.id} />} />
            )}
            {staff.is_active && hasSchedule === false ? (
                <AlertBanner
                    variant="warning"
                    title={t('staff.detail.noSchedule.title')}
                    message={t('staff.detail.noSchedule.text')}
                    action={<Link href={`${page}/schedule#week`} className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('staff.detail.noSchedule.action')}</Link>}
                />
            ) : null}

            <Card padding="md" className="space-y-4">
                <SectionHeader title={t('staff.detail.services.title')} />
                <StaffServicesEditor staffId={staff.id} staffBranchId={staff.branch_id} />
            </Card>

            {staff.is_active || access.has_account ? (
                <Card padding="md" className="space-y-3">
                    <SectionHeader title={t('staff.access.title')} />
                    <StaffAccess staff={{ id: staff.id, name: staff.full_name, phone: staff.phone }} bizName={bizName} access={access} active={staff.is_active} />
                </Card>
            ) : null}

            <Card padding="md" className="space-y-4">
                <SectionHeader title={t('staff.detail.sections.mainInfo.title')} />
                <StaffForm
                    initial={{
                        id: staff.id,
                        full_name: staff.full_name,
                        email: staff.email,
                        phone: staff.phone,
                        branch_id: staff.branch_id,
                        is_active: staff.is_active,
                        percent_master: Number(staff.percent_master ?? DEFAULT_PERCENT_MASTER),
                        hourly_rate: staff.hourly_rate === null ? null : Number(staff.hourly_rate),
                        ...(walkIn ? { walk_in_enabled: walkIn.accepts } : {}),
                    }}
                    money={!financeIsOff}
                />
            </Card>

            {ratingWeights ? (
                <Card padding="md" className="space-y-3">
                    <SectionHeader
                        title={t('staff.rating.title')}
                        description={t('staff.rating.subtitle').replace('{days}', String(ratingWeights.windowDays))}
                        action={<p className="type-metric text-[var(--text-primary)]">{score === null ? '—' : score.toFixed(1)}</p>}
                    />
                    <p className="type-caption text-[var(--text-secondary)]" data-testid="rating-index-caption">{t('ratings.index.caption', 'Индекс работы, видит только команда')}</p>
                    <p className="text-sm text-[var(--text-primary)]">{t(ratingAdvice(score))}</p>
                    <p className="type-caption text-[var(--text-secondary)]">
                        {[
                            [t('dashboard.rating.factor.reviews', 'Отзывы'), ratingWeights.reviews],
                            [t('dashboard.rating.factor.productivity', 'Продуктивность'), ratingWeights.productivity],
                            [t('dashboard.rating.factor.loyalty', 'Лояльность'), ratingWeights.loyalty],
                            [t('dashboard.rating.factor.discipline', 'Дисциплина'), ratingWeights.discipline],
                        ].map(([factor, weight]) => `${factor} ${weight}%`).join(' · ')}
                    </p>
                </Card>
            ) : null}

            <Reviews reviews={reviews} />

            {activeBranches.length > 1 ? (
                <p className="type-caption text-[var(--text-secondary)]">
                    {t('staff.detail.transfer.note')}{' '}
                    <Link href={`${page}/schedule`} className="font-medium text-[var(--accent-text)] hover:underline">{t('staff.detail.transfer.scheduleLink')}</Link>.
                </p>
            ) : null}

            {staff.is_active ? <DangerActions staffId={staff.id} staffName={staff.full_name} /> : null}
        </main>
    );
}

function Reviews({ reviews }: { reviews: Review[] }) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const [all, setAll] = useState(false);
    const average = reviews.reduce((sum, { rating }) => sum + rating, 0) / (reviews.length || 1);
    return (
        <Card padding="md" className="space-y-3">
            <SectionHeader
                title={t('staff.detail.sections.reviews.title')}
                action={reviews.length > 0 ? <p className="type-metric text-[var(--text-primary)]">{average.toFixed(1)}</p> : undefined}
            />
            {reviews.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">{t('staff.detail.reviews.empty')}</p> : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                    {(all ? reviews : reviews.slice(0, REVIEWS_SHOWN)).map((review) => (
                        <li key={review.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                            <p className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                                <Badge variant="warning">{review.rating}/5</Badge>
                                {review.client_name || readablePhone(review.client_phone) || t('staff.detail.reviews.client')}
                            </p>
                            <p className="type-caption text-[var(--text-secondary)]">
                                {[review.service_name || t('staff.detail.reviews.serviceMissing'), formatVisitDate(review.start_at, locale, tz)].join(' · ')}
                            </p>
                            {review.comment ? <p className="break-words text-sm text-[var(--text-primary)]">{review.comment}</p> : null}
                        </li>
                    ))}
                </ul>
            )}
            {!all && reviews.length > REVIEWS_SHOWN ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setAll(true)}>{t('staff.detail.reviews.all').replace('{count}', String(reviews.length))}</Button>
            ) : null}
        </Card>
    );
}
