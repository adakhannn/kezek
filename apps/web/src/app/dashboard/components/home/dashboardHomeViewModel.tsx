import type {
    DashboardHomeClientProps,
    DashboardHomeFocus,
    DashboardLaunchItem,
    DashboardMetricCard,
    DashboardQuickAction,
    DashboardRatingFactor,
} from './types';

import { formatLocalizedDate } from '@/lib/kyDateFormat';
import type { LaunchChecklist, LaunchStep } from '@/lib/launchChecklist';

type Translate = (key: string, fallback: string) => string;

const fill = (text: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce((acc, [name, value]) => acc.split(`{${name}}`).join(String(value)), text);

/** The title of a checklist step (also the "next step" of the banner after a save). */
export function launchStepTitle(key: LaunchStep['key'], t: Translate): string {
    switch (key) {
        case 'branch': return t('dashboard.launch.step.branch.title', 'Филиал и часы работы');
        case 'services': return t('dashboard.launch.step.services.title', 'Услуги');
        case 'staff': return t('dashboard.launch.step.staff.title', 'Мастера');
        case 'serviceStaff': return t('dashboard.launch.step.serviceStaff.title', 'Кто какие услуги делает');
        case 'staffSchedule': return t('dashboard.launch.step.staffSchedule.title', 'График мастеров');
        case 'contacts': return t('dashboard.launch.step.contacts.title', 'Контакты бизнеса');
        case 'notifications': return t('dashboard.launch.step.notifications.title', 'Где получать новые записи');
    }
}

/** What is left to do in a step that is not done. */
function launchStepHint(step: LaunchStep, checklist: LaunchChecklist, t: Translate): string {
    const isDone = (key: LaunchStep['key']) => checklist.steps.find((s) => s.key === key)?.done ?? false;
    switch (step.key) {
        case 'branch':
            return step.target.screen === 'branchHours'
                ? fill(t('dashboard.launch.step.branch.noHours', 'Укажите часы работы филиала «{name}».'), { name: step.target.name ?? '' })
                : t('dashboard.launch.step.branch.noBranch', 'Добавьте филиал и укажите часы работы.');
        case 'services': return t('dashboard.launch.step.services.todo', 'Добавьте хотя бы одну услугу с ценой и длительностью.');
        case 'staff': return t('dashboard.launch.step.staff.todo', 'Добавьте хотя бы одного мастера. Если принимаете клиентов сами, добавьте себя.');
        case 'serviceStaff':
            return isDone('services') && isDone('staff')
                ? fill(t('dashboard.launch.step.serviceStaff.todo', 'Услуг без мастера: {count}. Откройте услугу и отметьте, кто её делает.'), { count: step.missing })
                : t('dashboard.launch.step.serviceStaff.blocked', 'Сначала добавьте услуги и мастеров.');
        case 'staffSchedule':
            return isDone('staff')
                ? fill(t('dashboard.launch.step.staffSchedule.todo', 'Мастеров без графика: {count}. Без графика к мастеру нельзя записаться.'), { count: step.missing })
                : t('dashboard.launch.step.staffSchedule.blocked', 'Сначала добавьте мастеров.');
        case 'contacts': return t('dashboard.launch.step.contacts.todo', 'Укажите телефон, чтобы клиенты могли вам позвонить.');
        case 'notifications': return t('dashboard.launch.step.notifications.todo', 'Подключите Telegram или войдите в приложение Kezek, чтобы сразу узнавать о новых записях.');
    }
}

/** The checklist steps with their texts and links, in order. */
export function getLaunchItems(checklist: LaunchChecklist, t: Translate): DashboardLaunchItem[] {
    return checklist.steps.map((step) => ({
        key: step.key,
        title: launchStepTitle(step.key, t),
        hint: step.done ? t('dashboard.launch.stepDone', 'Сделано') : launchStepHint(step, checklist, t),
        href: step.href,
        done: step.done,
        required: step.required,
    }));
}

export function getDashboardHomeViewModel(
    props: DashboardHomeClientProps,
    locale: string,
    t: Translate,
) {
    const today = new Date(props.formattedDate);

    const displayBizName = props.bizName || t('dashboard.header.defaultBizName', 'Ваш бизнес в Kezek');
    const formattedDateLocalized = formatLocalizedDate(today, locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: props.timezone,
    });

    const launchItems = getLaunchItems(props.launchChecklist, t);
    const nextItem = launchItems.find((item) => item.key === props.launchChecklist.next) ?? null;

    const pending = props.staffApplications?.pending;
    const applicationsTitle = t('dashboard.applications.title', 'Заявки сотрудников');
    const primaryFocus: DashboardHomeFocus = pending != null && pending > 0
        ? {
              title: `${applicationsTitle} · ${pending}`,
              description: t('dashboard.applications.pending', 'Ожидают вашего решения. Рассмотрите заявки и выберите филиал для новых сотрудников.'),
              ctaLabel: t('dashboard.applications.review', 'Рассмотреть заявки'),
              href: '/dashboard/role-applications',
              tone: 'info',
          }
        : props.needOnboarding
        ? {
              title: t('dashboard.commandCenter.focus.setupTitle', 'Сначала доведите кабинет до рабочего состояния'),
              description:
                  nextItem?.hint ??
                  t(
                      'dashboard.commandCenter.focus.setupDesc',
                      'Добавьте базовые сущности и проверьте настройки, чтобы команда и клиенты могли работать без блокеров.',
                  ),
              ctaLabel: t('dashboard.commandCenter.focus.setupCta', 'Завершить настройку'),
              href: nextItem?.href ?? '/dashboard/bookings',
              tone: 'warning',
          }
        : props.bookingsToday > 0
          ? {
                title: t('dashboard.commandCenter.focus.todayTitle', 'Сегодня кабинет уже в рабочем режиме'),
                description: t(
                    'dashboard.commandCenter.focus.todayDesc',
                    'Проверьте календарь, загрузку команды и будьте готовы к ближайшим клиентам.',
                ),
                ctaLabel: t('dashboard.commandCenter.focus.todayCta', 'Открыть календарь'),
                href: '/dashboard/bookings',
                tone: 'info',
            }
          : {
                title: t('dashboard.commandCenter.focus.growthTitle', 'Сегодня можно заняться ростом кабинета'),
                description: t(
                    'dashboard.commandCenter.focus.growthDesc',
                    'Записей на сегодня нет, поэтому это хорошее время обновить услуги, график и доступность команды.',
                ),
                ctaLabel: t('dashboard.commandCenter.focus.growthCta', 'Проверить услуги'),
                href: '/dashboard/services',
                tone: 'success',
            };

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
            hint: t('dashboard.kpi.activeServicesHint', 'доступны для записи'),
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

    const addBranch: DashboardQuickAction = {
        key: 'addBranch',
        href: '/dashboard/branches/new',
        title: t('dashboard.quickActions.addBranch', 'Добавить филиал'),
        hint: t('dashboard.quickActions.addBranchHint', 'адрес и часы работы'),
        emphasis: t('dashboard.quickActions.addBranchEmphasis', 'Первый шаг'),
        className:
            'border-[var(--status-warning-border)] bg-amber-500/[0.07] text-[var(--text-primary)] hover:border-[var(--status-warning)] hover:bg-amber-500/[0.12]',
        hintClassName: 'text-[var(--text-muted)]',
    };

    // The app shows the same actions in the same order (ManageOverviewScreen QUICK_ACTIONS).
    const quickActions: DashboardQuickAction[] = [
        ...(props.branchesCount === 0 ? [addBranch] : []),
        {
            key: 'openCalendar',
            href: '/dashboard/bookings',
            title: t('dashboard.quickActions.openCalendar', 'Открыть календарь'),
            hint: t('dashboard.quickActions.openCalendarHint', 'посмотреть ближайшие записи'),
            emphasis: t('dashboard.quickActions.openCalendarEmphasis', 'Контроль дня'),
            className:
                'border-[var(--border-default)] bg-indigo-500/[0.07] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-indigo-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'addStaff',
            href: '/dashboard/staff/new',
            title: t('dashboard.quickActions.addStaff', 'Добавить сотрудника'),
            hint: t('dashboard.quickActions.addStaffHint', 'усилить команду или открыть новую смену'),
            emphasis: t('dashboard.quickActions.addStaffEmphasis', 'Рост команды'),
            className:
                'border-[var(--status-success-border)] bg-emerald-500/[0.07] text-[var(--text-primary)] hover:border-[var(--status-success)] hover:bg-emerald-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'addService',
            href: '/dashboard/services/new',
            title: t('dashboard.quickActions.addService', 'Добавить услугу'),
            hint: t('dashboard.quickActions.addServiceHint', 'обновить каталог, цену и длительность'),
            emphasis: t('dashboard.quickActions.addServiceEmphasis', 'Каталог услуг'),
            className:
                'border-[var(--status-info-border)] bg-sky-500/[0.07] text-[var(--text-primary)] hover:border-[var(--status-info)] hover:bg-sky-500/[0.12]',
            hintClassName: 'text-[var(--text-muted)]',
        },
        {
            key: 'assignServices',
            href: '/dashboard/staff',
            title: t('dashboard.quickActions.assignServices', 'Назначить услуги сотруднику'),
            hint: t('dashboard.quickActions.assignServicesHint', 'проверить связки между командой и услугами'),
            emphasis: t('dashboard.quickActions.assignServicesEmphasis', 'Операционная точность'),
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
        launchItems,
        primaryFocus,
        metricCards,
        quickActions,
        ratingFactors,
    };
}
