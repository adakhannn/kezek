/**
 * «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md): which sections of a business are shown. One resolver for the server,
 * the site and the app; the app and the site only draw its answer. A missing row means on, and whatever cannot be read
 * counts as on: an extra menu item is better than a section that vanished after a network error (the server still refuses
 * to create anything in a section that is off).
 */

/** Every section of the design and the ones that can be switched (set_business_section has the same list). */
export const BUSINESS_SECTIONS = ['supplies', 'visit_packages', 'gift_certificates', 'promotions', 'assistant', 'reports', 'finance'] as const;
export type BusinessSection = (typeof BUSINESS_SECTIONS)[number];

export const SWITCHABLE_SECTIONS = ['supplies', 'visit_packages', 'gift_certificates', 'promotions', 'assistant', 'reports', 'finance'] as const satisfies readonly BusinessSection[];
export type SwitchableSection = (typeof SWITCHABLE_SECTIONS)[number];

/**
 * on; off (the owner switched it off); closing (off, but what was sold or is owed still has to be served: shown, nothing
 * new); locked (the tariff does not have it: shown with the usual lock); unavailable (this deployment does not have it).
 */
export type SectionState = 'on' | 'closing' | 'off' | 'locked' | 'unavailable';
export type SectionStates = Record<BusinessSection, SectionState>;

export type SectionRow = { section: string; is_on: boolean };

export function isBusinessSection(value: unknown): value is BusinessSection {
    return typeof value === 'string' && (BUSINESS_SECTIONS as readonly string[]).includes(value);
}

export function isSwitchableSection(value: unknown): value is SwitchableSection {
    return typeof value === 'string' && (SWITCHABLE_SECTIONS as readonly string[]).includes(value);
}

/**
 * The state of every section. deployment and plan: false = it does not have the section (absent = it does). rows: the
 * business's saved switches, null when they could not be read (then nothing is off). obligations: sections that still have
 * something to serve. The owner's «off» wins over the tariff lock: a section hidden on purpose sells nothing.
 */
export function resolveSections(input: {
    deployment?: Partial<Record<BusinessSection, boolean>>;
    plan?: Partial<Record<BusinessSection, boolean>>;
    rows: readonly SectionRow[] | null;
    obligations?: Partial<Record<BusinessSection, boolean>>;
}): SectionStates {
    const off = new Set((input.rows ?? []).filter((row) => row.is_on === false).map((row) => row.section));
    const state = (section: BusinessSection): SectionState => {
        if (input.deployment?.[section] === false) return 'unavailable';
        if (off.has(section)) return input.obligations?.[section] ? 'closing' : 'off';
        return input.plan?.[section] === false ? 'locked' : 'on';
    };
    return Object.fromEntries(BUSINESS_SECTIONS.map((section) => [section, state(section)])) as SectionStates;
}

/** Whether menus, home cards and links show the section. */
export function sectionVisible(states: Partial<SectionStates> | null | undefined, section: BusinessSection): boolean {
    const state = states?.[section];
    return state !== 'off' && state !== 'unavailable';
}

/** Whether something new may be offered: not in a section that is off, also while sold packages are still served (closing). */
export function sectionAcceptsNew(states: Partial<SectionStates> | null | undefined, section: BusinessSection): boolean {
    return sectionVisible(states, section) && states?.[section] !== 'closing';
}

/** The position of the switch in «Разделы»: closing is switched off too. */
export function sectionSwitchedOn(state: SectionState): boolean {
    return state !== 'off' && state !== 'closing';
}

/** Sections the owner switched off: the number in «Ещё разделы». */
export function hiddenSections(states: Partial<SectionStates> | null | undefined): BusinessSection[] {
    return BUSINESS_SECTIONS.filter((section) => states?.[section] === 'off');
}

const STATES: readonly string[] = ['on', 'closing', 'off', 'locked', 'unavailable'];

/** The `sections` object of an API answer; unknown keys are dropped and a missing or unknown state reads as on. */
export function parseSectionStates(value: unknown): SectionStates {
    const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    return Object.fromEntries(BUSINESS_SECTIONS.map((section) => {
        const state = record[section];
        return [section, typeof state === 'string' && STATES.includes(state) ? state : 'on'];
    })) as SectionStates;
}

// ---------------------------------------------------------------- features that already have their own switch

/**
 * «Автоматические функции»: the settings screen shows and changes the value each feature already has, through the route
 * its own settings use. They are never sections and have no second flag.
 */
export const FEATURE_SWITCHES = [
    'walk_in_queue', 'days_off', 'client_chat', 'whatsapp_chat', 'telegram_chat',
    'review_requests', 'return_reminders', 'digest_email', 'digest_push', 'rankings',
] as const;
export type FeatureSwitch = (typeof FEATURE_SWITCHES)[number];

/** The live queue has three positions; everything else is on or off. */
export const QUEUE_MODES = ['off', 'staff', 'clients'] as const;
export type QueueMode = (typeof QUEUE_MODES)[number];

/** Why a switch that is off cannot be switched on; a switch that is on can always be switched off. */
export type FeatureBlock = 'not_connected' | 'not_in_plan';

export type FeatureSwitchState =
    | { key: 'walk_in_queue'; mode: QueueMode }
    | { key: Exclude<FeatureSwitch, 'walk_in_queue'>; on: boolean; block?: FeatureBlock };

type FeatureRequest = { path: string; method: 'POST' | 'PUT'; body: Record<string, unknown> };

/** The existing route and body that change the value (the only writers of these settings). */
export function featureSwitchRequest(key: FeatureSwitch, value: boolean | QueueMode): FeatureRequest {
    const settings = (body: Record<string, unknown>): FeatureRequest => ({ path: '/api/dashboard/contact-settings', method: 'POST', body });
    const chat = (body: Record<string, unknown>): FeatureRequest => ({ path: '/api/dashboard/client-assistant', method: 'POST', body });
    const digest = (body: Record<string, unknown>): FeatureRequest => ({ path: '/api/dashboard/weekly-digest', method: 'PUT', body });
    const on = value === true;
    switch (key) {
        case 'walk_in_queue': return settings({ walkInQueue: { mode: value === true ? 'staff' : value === false ? 'off' : value } });
        case 'review_requests': return settings({ reviewRequests: on });
        // The stored value is the opposite: «keep the business out of the rankings».
        case 'rankings': return settings({ rankingOptOut: !on });
        case 'days_off': return { path: '/api/dashboard/days-off/settings', method: 'PUT', body: { enabled: on } };
        case 'return_reminders': return { path: '/api/dashboard/return-reminders', method: 'PUT', body: { enabled: on } };
        case 'client_chat': return chat({ enabled: on });
        case 'whatsapp_chat': return chat({ whatsapp_enabled: on });
        case 'telegram_chat': return chat({ telegram_enabled: on });
        case 'digest_email': return digest({ email_enabled: on });
        case 'digest_push': return digest({ push_enabled: on });
    }
}

// ---------------------------------------------------------------- the settings screen

/** What clients hold now (business_section_obligations): the owner reads it before switching off. */
export type SectionObligations = {
    /** Sold packages with visits left and a valid term, their clients, and the visits. */
    packages: number;
    package_clients: number;
    package_visits: number;
    /** Active promotions, and clients' future bookings in the branches where they apply. */
    promotions: number;
    promotion_bookings: number;
    /** Gift certificates that can still pay, and the money left on them. */
    certificates: number;
    certificates_left: number;
};

export function parseSectionObligations(value: unknown): SectionObligations | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const keys = ['packages', 'package_clients', 'package_visits', 'promotions', 'promotion_bookings', 'certificates', 'certificates_left'] as const;
    if (keys.some((key) => typeof record[key] !== 'number')) return null;
    return Object.fromEntries(keys.map((key) => [key, record[key]])) as SectionObligations;
}

/** What must be settled before «Финансы» can be switched off, and what the owner reads first (business_finance_obligations). */
export type FinanceObligations = {
    /** Refusals: an open shift, money owed to a master (a dismissed one too), a prepaid package with visits left. */
    open_shifts: Array<{ staff_id: string; name: string; date: string }>;
    debts: Array<{ staff_id: string; name: string; is_active: boolean; amount: number }>;
    prepaid_packages: number;
    prepaid_clients: number;
    prepaid_visits: number;
    /** Another refusal: gift certificates that can still pay, and the money left on them. */
    certificates: number;
    certificates_left: number;
    /** Not refusals: masters who owe the business, and past visits nobody finished. */
    advances: Array<{ staff_id: string; name: string; amount: number }>;
    unfinished_visits: number;
};

export function parseFinanceObligations(value: unknown): FinanceObligations | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const counts = ['prepaid_packages', 'prepaid_clients', 'prepaid_visits', 'certificates', 'certificates_left', 'unfinished_visits'] as const;
    const lists = ['open_shifts', 'debts', 'advances'] as const;
    if (counts.some((key) => typeof record[key] !== 'number') || lists.some((key) => !Array.isArray(record[key]))) return null;
    return Object.fromEntries([...counts, ...lists].map((key) => [key, record[key]])) as FinanceObligations;
}

/** Whether the database would refuse to switch «Финансы» off now; it checks again itself. */
export function financeOffBlocked(open: FinanceObligations | null): boolean {
    return open !== null && (open.open_shifts.length > 0 || open.debts.length > 0 || open.prepaid_packages > 0 || open.certificates > 0);
}

// ---------------------------------------------------------------- the time «Финансы» were off

/** One stretch of days without amounts; to: null = still off. Days of the business's own calendar, YYYY-MM-DD. */
export type FinanceOffPeriod = {
    from: string;
    to: string | null;
    /** Visits that took place and have no amount. */
    visits: number;
    /** Of them, visits a prepaid package paid, and their money: they are in the package's ledger, not in the turnover. */
    package_visits: number;
    package_amount: number;
};
/** whole: the asked period lies inside such days entirely, so its sums are not zeros but absent. */
export type FinanceOffPeriods = { off_now: boolean; whole: boolean; periods: FinanceOffPeriod[] };

export function parseFinanceOffPeriods(value: unknown): FinanceOffPeriods | null {
    const record = value as Partial<FinanceOffPeriods> | null;
    if (!record || typeof record !== 'object' || !Array.isArray(record.periods)) return null;
    const day = (item: unknown) => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item);
    return {
        off_now: record.off_now === true,
        whole: record.whole === true,
        periods: record.periods.filter((period) => day(period?.from) && (period.to === null || day(period.to))).map((period) => ({
            from: period.from, to: period.to,
            visits: Number(period.visits) || 0, package_visits: Number(period.package_visits) || 0, package_amount: Number(period.package_amount) || 0,
        })),
    };
}

/**
 * What a screen, a letter or a file with sums says about the days without them, one sentence an item; empty when finance was
 * on. The caller brings its dictionary (sections.financeOff.*), and its own format of a day and of money.
 */
export function financeOffLines(off: FinanceOffPeriods, t: (key: string) => string, day: (date: string) => string, money: (amount: number) => string): string[] {
    const fill = (key: string, values: Record<string, string | number>) =>
        Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(String(value)), t(`sections.financeOff.${key}`));
    const lines = off.periods.flatMap((period) => {
        const key = period.to === null ? 'open' : period.to === period.from ? 'day' : 'period';
        const sentence = [
            fill(key, { from: day(period.from), to: period.to ? day(period.to) : '' }),
            ...(period.visits > 0 ? [fill('visits', { visits: period.visits })] : []),
            ...(period.package_visits > 0 ? [fill('package', { count: period.package_visits, amount: money(period.package_amount) })] : []),
        ];
        return [sentence.join(' ')];
    });
    return off.whole && lines.length > 0 ? [...lines, t('sections.financeOff.whole')] : lines;
}

export type SectionSetting = { key: SwitchableSection; state: SectionState };

/** GET /api/dashboard/sections and the answer of its PUT. */
export type SectionsSettings = {
    sections: SectionSetting[];
    features: FeatureSwitchState[];
    /** Items on the supplies lists now: the dialog says they stay. null = unread. */
    supplies_pending: number | null;
    /** null = unread: the dialog then says the same without numbers. */
    obligations: SectionObligations | null;
    /** null = unread: the dialog has no numbers then, and the server still refuses. */
    finance: FinanceObligations | null;
};

export function parseSectionsSettings(value: unknown): SectionsSettings | null {
    const record = value as Partial<SectionsSettings> | null;
    if (!record || typeof record !== 'object' || !Array.isArray(record.sections) || !Array.isArray(record.features)) return null;
    return {
        sections: record.sections.filter((row) => isSwitchableSection(row?.key) && STATES.includes(row.state))
            .map((row) => ({ key: row.key, state: row.state })),
        // A switch this version does not know is left out, never drawn without a name.
        features: record.features.filter((row) => (FEATURE_SWITCHES as readonly string[]).includes(row?.key)),
        supplies_pending: typeof record.supplies_pending === 'number' ? record.supplies_pending : null,
        obligations: parseSectionObligations(record.obligations),
        finance: parseFinanceObligations(record.finance),
    };
}
