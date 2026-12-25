'use client';

import { BookingLinkCard } from './home/BookingLinkCard';
import { DashboardHomeHero } from './home/DashboardHomeHero';
import { DashboardLaunchChecklist } from './home/DashboardLaunchChecklist';
import { DashboardMetricsGrid } from './home/DashboardMetricsGrid';
import { DashboardQuickActionsCard } from './home/DashboardQuickActionsCard';
import { DashboardRatingCard } from './home/DashboardRatingCard';
import { KezekMonthCard } from './home/KezekMonthCard';
import { getDashboardHomeViewModel } from './home/dashboardHomeViewModel';
import { type DashboardHomeClientProps } from './home/types';

import { FavoritesOwnerHomeStat } from '@/app/_components/favorites/FavoritesOwnerStats';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WeeklyDigestHomeCard } from '@/app/dashboard/analytics/WeeklyDigestCard';
import { SelfStaffButton } from '@/app/dashboard/staff/SelfStaffButton';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import { OwnerRankingsCard } from '@/components/rankings/RankingCards';

export function DashboardHomeClient(props: DashboardHomeClientProps) {
    const { t, locale } = useLanguage();
    const viewModel = getDashboardHomeViewModel(props, locale, t);
    // Until somebody can be booked the launch steps are the page: they stand first, and the shortcuts to the same screens wait.
    const { bookable } = props.launchChecklist;
    const launchChecklist = (
        <DashboardLaunchChecklist
            items={viewModel.launchItems}
            ready={props.launchChecklist.ready}
            title={t('dashboard.launch.title', 'Запуск онлайн-записи')}
            progressLabel={t('dashboard.launch.progress', 'Сделано {done} из {total}')}
            introLabel={t(bookable ? 'dashboard.launch.introBookable' : 'dashboard.launch.intro')}
            readyLabel={t('dashboard.launch.ready', 'Готово')}
            readyText={t('dashboard.launch.readyText', 'Клиенты уже могут записаться онлайн. Остались рекомендуемые шаги.')}
            recommendedLabel={t('dashboard.launch.recommended', 'Рекомендуем')}
            selfStaffAction={props.canAddSelfAsStaff ? <SelfStaffButton /> : undefined}
        />
    );

    return (
        <main className="mx-auto max-w-[var(--container-2xl)] space-y-6 px-4 py-6 lg:px-8 lg:py-7">
            <BookingsToDecidePanel bizId={props.bizId} timeZone={props.timezone} />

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

            {bookable ? null : launchChecklist}

            <DashboardQuickActionsCard
                actions={viewModel.quickActions}
                focus={viewModel.primaryFocus}
                title={t('dashboard.quickActions.title', 'Быстрые действия')}
            />

            <DashboardMetricsGrid
                cards={viewModel.metricCards}
                ariaLabel={t('dashboard.metrics.ariaLabel', 'Ключевые показатели')}
            />

            <KezekMonthCard stats={props.kezekMonth} />

            {props.reportsVisible ? <WeeklyDigestHomeCard /> : null}

            {bookable ? launchChecklist : null}

            {props.bookingLink ? (
                <BookingLinkCard url={props.bookingLink} bizName={props.bizName} ready={props.launchChecklist.ready} bookable={bookable} />
            ) : null}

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
                title={t('dashboard.rating.title', 'Рейтинг бизнеса в Kezek')}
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
