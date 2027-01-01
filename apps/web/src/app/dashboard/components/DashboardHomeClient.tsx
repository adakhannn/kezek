'use client';

import { allOpenToClients, launchPlan } from '@shared-client/launchSteps';
import { useEffect } from 'react';

import { BookingLinkCard } from './home/BookingLinkCard';
import { DashboardHomeHero } from './home/DashboardHomeHero';
import { DashboardLaunchChecklist } from './home/DashboardLaunchChecklist';
import { DashboardMetricsGrid } from './home/DashboardMetricsGrid';
import { DashboardQuickActionsCard } from './home/DashboardQuickActionsCard';
import { DashboardRatingCard } from './home/DashboardRatingCard';
import { KezekMonthCard } from './home/KezekMonthCard';
import { getDashboardHomeViewModel } from './home/dashboardHomeViewModel';
import { type DashboardHomeClientProps } from './home/types';
import { setLaunching } from './launchMode';

import { FavoritesOwnerHomeStat } from '@/app/_components/favorites/FavoritesOwnerStats';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WeeklyDigestHomeCard } from '@/app/dashboard/analytics/WeeklyDigestCard';
import { SelfStaffButton } from '@/app/dashboard/staff/SelfStaffButton';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import { OwnerRankingsCard } from '@/components/rankings/RankingCards';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

export function DashboardHomeClient(props: DashboardHomeClientProps) {
    const { t, locale } = useLanguage();
    const viewModel = getDashboardHomeViewModel(props, locale, t);
    const { bizId, launchChecklist, bookingLink } = props;
    const { bookable } = launchChecklist;
    // Until somebody can be booked the next step follows the owner over the cabinet (LaunchGuide).
    useEffect(() => { setLaunching(bizId, !bookable); }, [bizId, bookable]);

    const { stage } = launchPlan(launchChecklist);
    const launchSteps = <DashboardLaunchChecklist checklist={launchChecklist} selfStaffAction={props.canAddSelfAsStaff ? <SelfStaffButton /> : undefined} />;
    const quickActions = (
        <DashboardQuickActionsCard
            actions={viewModel.quickActions}
            focus={viewModel.primaryFocus}
            title={t('dashboard.quickActions.title', 'Быстрые действия')}
        />
    );

    // Nobody has come yet: no zeros and no reports, only what brings the first client, the steps and then the link to send.
    if (!props.hadClients) {
        return (
            <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 lg:px-8 lg:py-7" data-testid="dashboard-first-steps">
                <header className="flex flex-wrap items-center justify-between gap-3">
                    <h1 className="type-page-title min-w-0 break-words [color:var(--text-primary)]">{viewModel.displayBizName}</h1>
                    {bookable ? (
                        <Link href="/dashboard/bookings?new=1" className={buttonStyles({ variant: 'outline' })}>{t('bookings.new', 'Новая запись')}</Link>
                    ) : null}
                </header>
                {bookable && bookingLink ? <BookingLinkCard url={bookingLink} bizName={props.bizName} ready={allOpenToClients(launchChecklist)} bookable first inCatalog={props.inCatalog} /> : null}
                {launchSteps}
                {quickActions}
            </main>
        );
    }

    return (
        <main className="mx-auto max-w-[var(--container-2xl)] space-y-6 px-4 py-6 lg:px-8 lg:py-7">
            <BookingsToDecidePanel bizId={bizId} timeZone={props.timezone} />

            <DashboardHomeHero
                displayBizName={viewModel.displayBizName}
                formattedDateLocalized={viewModel.formattedDateLocalized}
                bizCity={props.bizCity}
                bookingsToday={props.bookingsToday}
                staffActive={props.staffActive}
                bookingsTodayLabel={t('dashboard.stats.bookingsToday', 'Брони сегодня')}
                bookingsTodayHint={t('dashboard.stats.bookingsTodayHint', 'в календаре записи')}
                activeStaffLabel={t('dashboard.stats.activeStaff', 'Активных сотрудников')}
                activeStaffHint={t('dashboard.stats.activeStaffHint', 'готовы принимать клиентов')}
                badgeLabel={t('dashboard.header.badge', 'Кабинет владельца бизнеса')}
                newBookingLabel={bookable ? t('bookings.new', 'Новая запись') : null}
            />

            {stage === 'advice' ? null : launchSteps}

            {quickActions}

            <DashboardMetricsGrid
                cards={viewModel.metricCards}
                ariaLabel={t('dashboard.metrics.ariaLabel', 'Ключевые показатели')}
            />

            <KezekMonthCard stats={props.kezekMonth} />

            {props.reportsVisible ? <WeeklyDigestHomeCard /> : null}

            {stage === 'advice' ? launchSteps : null}

            {bookingLink ? <BookingLinkCard url={bookingLink} bizName={props.bizName} ready={allOpenToClients(launchChecklist)} bookable={bookable} inCatalog={props.inCatalog} /> : null}

            {props.reviewRequests ? (
                <p className="type-caption rounded-xl border border-[var(--border-subtle,#e5e7eb)] px-4 py-3 text-[var(--text-secondary)]" data-testid="review-request-stats">
                    {t('ratings.reviewRequests.homeStat', 'Отзывы клиентов. За 30 дней: попросили {asked}, ответили {answered}')
                        .replace('{asked}', String(props.reviewRequests.asked))
                        .replace('{answered}', String(props.reviewRequests.answered))}
                </p>
            ) : null}

            <FavoritesOwnerHomeStat total={props.favoritesTotal} />

            <OwnerRankingsCard />

            {/* Audit P2: «Индекс работы» only once the business's city has enough businesses with reviews. */}
            <DashboardRatingCard
                ratingWeights={props.workIndexOpen ? props.ratingWeights : null}
                ratingScore={props.ratingScore}
                ratingConfigScope={props.ratingConfigScope}
                ratingFactors={viewModel.ratingFactors}
                title={t('dashboard.rating.title', 'Рейтинг бизнеса в Kelchi')}
                subtitleTemplate={t(
                    'dashboard.rating.subtitle',
                    'Каждый день влияет на итоговый балл за последние {days} дней.',
                )}
                bizScopeLabel={t(
                    'dashboard.rating.scope.biz',
                    'Для этого бизнеса действует своя формула рейтинга.',
                )}
                globalScopeLabel={t(
                    'dashboard.rating.scope.global',
                    'Сейчас используется глобальная формула рейтинга платформы.',
                )}
                scoreLabel={t('dashboard.rating.scoreLabel', 'Текущий балл')}
                noRatingLabel={t('ratings.index.noData', 'Пока нет данных')}
                lowRatingHint={t('common.rating.lowRatingHint', 'низкий рейтинг')}
                overallHint={t('ratings.index.caption', 'Индекс работы, видит только команда')}
            />
        </main>
    );
}
