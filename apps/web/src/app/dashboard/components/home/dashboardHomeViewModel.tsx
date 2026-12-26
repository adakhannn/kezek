import type {
    DashboardHomeClientProps,
    DashboardHomeFocus,
    DashboardMetricCard,
    DashboardQuickAction,
    DashboardRatingFactor,
} from './types';

import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Translate = (key: string, fallback: string) => string;

export function getDashboardHomeViewModel(
    props: DashboardHomeClientProps,
    locale: string,
    t: Translate,
) {
    const today = new Date(props.formattedDate);

    const displayBizName = props.bizName || t('dashboard.header.defaultBizName', 'Ваш бизнес в Kelchi');
    const formattedDateLocalized = formatLocalizedDate(today, locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: props.timezone,
    });

    const pending = props.staffApplications?.pending;
    const applicationsTitle = t('dashboard.applications.title', 'Заявки сотрудников');
    const { bookable } = props.launchChecklist;
    const applicationsFocus: DashboardHomeFocus | null = pending != null && pending > 0
        ? {
              title: `${applicationsTitle} · ${pending}`,
              description: t('dashboard.applications.pending', 'Ожидают вашего решения. Рассмотрите заявки и выберите филиал для новых сотрудников.'),
              ctaLabel: t('dashboard.applications.review', 'Рассмотреть заявки'),
              href: '/dashboard/role-applications',
              tone: 'info',
          }
        : null;
    // While something of the setup is left the launch checklist stands above and says it; before the first client there is no day to talk about.
    const primaryFocus: DashboardHomeFocus | null = applicationsFocus ?? (!bookable || !props.hadClients
        ? null
        : props.bookingsToday > 0
          ? {
                title: t('dashboard.commandCenter.focus.todayTitle', 'Сегодня есть записи'),
                description: t(
                    'dashboard.commandCenter.focus.todayDesc',
                    'Откройте календарь: кто придёт, к какому мастеру и во сколько.',
                ),
                ctaLabel: t('dashboard.commandCenter.focus.todayCta', 'Открыть календарь'),
                href: '/dashboard/bookings',
                tone: 'info',
            }
          : {
                title: t('dashboard.commandCenter.focus.growthTitle', 'На сегодня записей нет'),
                description: t(
                    'dashboard.commandCenter.focus.growthDesc',
                    'Есть время проверить услуги, цены и график мастеров.',
                ),
                ctaLabel: t('dashboard.commandCenter.focus.growthCta', 'Проверить услуги'),
                href: '/dashboard/services',
                tone: 'success',
            });

    const metricCards: DashboardMetricCard[] = [
        {
            key: 'bookingsToday',
            value: props.bookingsToday,
            title: t('dashboard.kpi.bookingsToday', 'Брони сегодня'),
            hint: t('dashboard.stats.bookingsTodayHint', 'в календаре записи'),
            href: '/dashboard/bookings',
            actionLabel: t('dashboard.kpi.openCalendar', 'Открыть календарь'),
            borderClassName: 'border-[var(--border-default)] hover:border-[var(--border-strong)]',
            iconWrapperClassName: 'bg-[var(--surface-raised)] text-[var(--accent-text)]',
            linkClassName: 'text-[var(--accent-text)] hover:text-[var(--text-secondary)]',
            icon: (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                    />
                </svg>
            ),
        },
        {
            key: 'activeStaff',
            value: props.staffActive,
            title: t('dashboard.kpi.activeStaff', 'Активные сотрудники'),
            hint: t('dashboard.stats.activeStaffHint', 'готовы принимать клиентов'),
            href: '/dashboard/staff',
            actionLabel: t('dashboard.kpi.manageStaff', 'Управлять сотрудниками'),
            borderClassName: 'border-[var(--status-success-border)] hover:border-[var(--status-success-border)]',
            iconWrapperClassName: 'bg-[var(--status-success-soft)] text-[var(--status-success)]',
            linkClassName: 'text-[var(--status-success-text)] hover:text-[var(--status-success-text)]',
            icon: (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                    />
                </svg>
            ),
        },
        {
            key: 'activeServices',
            value: props.servicesActive,
            title: t('dashboard.kpi.activeServices', 'Активные услуги'),
            hint: t('dashboard.kpi.activeServicesHint', 'во всех филиалах'),
            href: '/dashboard/services',
            actionLabel: t('dashboard.kpi.goToServices', 'Перейти к услугам'),
            borderClassName: 'border-[var(--status-info-border)] hover:border-[var(--status-info-border)]',
            iconWrapperClassName: 'bg-[var(--status-info-soft)] text-[var(--status-info)]',
            linkClassName: 'text-[var(--status-info-text)] hover:text-[var(--status-info-text)]',
            icon: (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                    />
                </svg>
            ),
        },
        {
            key: 'branches',
            value: props.branchesCount,
            title: t('dashboard.kpi.branches', 'Филиалы'),
            hint: t('dashboard.kpi.branchesHint', 'рабочие точки бизнеса'),
            href: '/dashboard/branches',
            actionLabel: t('dashboard.kpi.branchesList', 'Список филиалов'),
            borderClassName: 'border-purple-100 hover:border-purple-200 dark:border-purple-900/40',
            iconWrapperClassName: 'bg-purple-50 text-purple-500 dark:bg-purple-950/40',
            linkClassName: 'text-purple-600 hover:text-purple-700 dark:text-purple-400 dark:hover:text-purple-300',
            icon: (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                    />
                </svg>
            ),
        },
    ];

    // The app shows the same actions in the same order (overviewData QUICK_ACTIONS). None while nobody can be booked:
    // the launch checklist leads to the same screens.
    const quickActions: DashboardQuickAction[] = !bookable ? [] : [
        {
            key: 'openCalendar',
            href: '/dashboard/bookings',
            title: t('dashboard.quickActions.openCalendar', 'Открыть календарь'),
            hint: t('dashboard.quickActions.openCalendarHint', 'посмотреть ближайшие записи'),
            className:
                'border-[var(--border-default)] bg-indigo-500/[0.07] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-indigo-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'addStaff',
            href: '/dashboard/staff/new',
            title: t('dashboard.quickActions.addStaff', 'Добавить сотрудника'),
            hint: t('dashboard.quickActions.addStaffHint', 'имя, телефон и филиал'),
            className:
                'border-[var(--status-success-border)] bg-emerald-500/[0.07] text-[var(--text-primary)] hover:border-[var(--status-success)] hover:bg-emerald-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'addService',
            href: '/dashboard/services/new',
            title: t('dashboard.quickActions.addService', 'Добавить услугу'),
            hint: t('dashboard.quickActions.addServiceHint', 'указать цену и длительность'),
            className:
                'border-[var(--status-info-border)] bg-sky-500/[0.07] text-[var(--text-primary)] hover:border-[var(--status-info)] hover:bg-sky-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'assignServices',
            href: '/dashboard/staff',
            title: t('dashboard.quickActions.assignServices', 'Назначить услуги'),
            hint: t('dashboard.quickActions.assignServicesHint', 'кто какие услуги делает'),
            className:
                'border-purple-500/25 bg-purple-500/[0.07] text-[var(--text-primary)] hover:border-purple-400/55 hover:bg-purple-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
    ];

    const ratingFactors: DashboardRatingFactor[] = props.ratingWeights
        ? [
              {
                  key: 'reviews',
                  label: t('dashboard.rating.factor.reviews', 'Отзывы'),
                  value: props.ratingWeights.reviews,
                  dotClassName: 'bg-[var(--status-success)]',
              },
              {
                  key: 'productivity',
                  label: t('dashboard.rating.factor.productivity', 'Количество клиентов'),
                  value: props.ratingWeights.productivity,
                  dotClassName: 'bg-[var(--ink-fill)]',
              },
              {
                  key: 'loyalty',
                  label: t('dashboard.rating.factor.loyalty', 'Возвращаемость клиентов'),
                  value: props.ratingWeights.loyalty,
                  dotClassName: 'bg-[var(--status-info)]',
              },
              {
                  key: 'discipline',
                  label: t('dashboard.rating.factor.discipline', 'Дисциплина'),
                  value: props.ratingWeights.discipline,
                  dotClassName: 'bg-[var(--status-danger)]',
              },
          ]
        : [];

    return {
        displayBizName,
        formattedDateLocalized,
        primaryFocus,
        metricCards,
        quickActions,
        ratingFactors,
    };
}
