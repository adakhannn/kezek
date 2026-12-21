export type DashboardHomeClientProps = {
    bizId: string;
    staffApplications?: import('@/lib/staffApplicationSummary').StaffApplicationSummary;
    bizName: string | null;
    bizCity: string | null;
    formattedDate: string;
    /** The business time zone: «today» is its day, the same on the server and in the browser. */
    timezone: string;
    bookingsToday: number;
    staffActive: number;
    servicesActive: number;
    branchesCount: number;
    needOnboarding: boolean;
    launchChecklist: import('@/lib/launchChecklist').LaunchChecklist;
    /** The public booking link to share («Ваша ссылка для клиентов»); null without a slug. */
    bookingLink?: string | null;
    /** The owner has no active staff card: «Я сам работаю мастером» is offered. */
    canAddSelfAsStaff?: boolean;
    ratingScore: number | null;
    ratingConfigScope: 'biz' | 'global' | null;
    ratingWeights: {
        reviews: number;
        productivity: number;
        loyalty: number;
        discipline: number;
        windowDays: number;
    } | null;
    /** «Индекс работы» is shown (audit P2: a branch in an open ranking city); absent or false hides the card. */
    workIndexOpen?: boolean;
    /** Review requests of the last 30 days (docs/REVIEW_REQUESTS.md); null when they could not be read. */
    reviewRequests?: { asked: number; answered: number; days: number } | null;
    /**
     * Distinct clients with a branch of the business in favorites (favorites CONTRACT §3A, §5A): null when
     * the feature is off or the read failed (no line); undefined when the home data has no such field (the
     * line reads GET /api/dashboard/favorites itself).
     */
    favoritesTotal?: number | null;
    /** «Kezek в этом месяце» (audit P18); null or absent hides the card. */
    kezekMonth?: import('@/lib/kezekMonthStats').KezekMonthStats | null;
    /** The owner keeps «Отчёты» on (docs/BUSINESS_SECTIONS.md); off, the home page has no «Итоги недели». */
    reportsVisible: boolean;
};

export type DashboardMetricCard = {
    key: string;
    value: number;
    title: string;
    hint: string;
    href: string;
    actionLabel: string;
    borderClassName: string;
    iconWrapperClassName: string;
    linkClassName: string;
    icon: React.ReactNode;
};

export type DashboardQuickAction = {
    key: string;
    href: string;
    title: string;
    hint: string;
    emphasis: string;
    className: string;
    hintClassName: string;
};

export type DashboardRatingFactor = {
    key: string;
    label: string;
    value: number;
    dotClassName: string;
};

export type DashboardHomeFocus = {
    title: string;
    description: string;
    ctaLabel: string;
    href: string;
    tone: 'warning' | 'info' | 'success';
};

/** One step of the launch checklist, as the home shows it. */
export type DashboardLaunchItem = {
    key: import('@/lib/launchChecklist').LaunchStepKey;
    title: string;
    hint: string;
    href: string;
    done: boolean;
    required: boolean;
};
