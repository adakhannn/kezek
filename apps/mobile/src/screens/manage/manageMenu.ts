import type { Ionicons } from '@expo/vector-icons';
import type { BusinessSection } from '@shared-client/sections';

import type { MobileI18nKey } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import type { Business } from '../dashboard/types';

/** Management screens take the business they manage; the hub makes it current first. */
export type ManageRouteParams = { bizId: string; bizName?: string; tz?: string | null };

/** Routes of RootStackParamList whose params are exactly ManageRouteParams. */
export type ManageRoute = {
    [K in keyof RootStackParamList]: RootStackParamList[K] extends ManageRouteParams ? K : never;
}[keyof RootStackParamList];

export type ManageMenuItem = {
    /**
     * The website section in camelCase (/dashboard/role-applications → 'roleApplications'); the
     * overview screen links to 'staff', 'services' and 'branches' by this key.
     */
    key: string;
    icon: keyof typeof Ionicons.glyphMap;
    label: MobileI18nKey;
    route: ManageRoute;
    /** Who sees the item (the website's rule for that page); all managing roles when absent. */
    roles?: NonNullable<Business['role']>[];
    /** The section the owner can hide (docs/BUSINESS_SECTIONS.md); an item without one is always in the menu. */
    section?: BusinessSection;
    /** Set up once and rarely opened: a plain list under the tiles, not a tile (audit U8). */
    rare?: true;
};

/**
 * The business management sections of the Business tab, one per website dashboard section (/dashboard/*), in the order of
 * the website menu (MobileSidebar.tsx). The website's «Главная» is the Business tab itself; its numbers, launch steps and
 * booking link are «Сводка», kept with the sections set up once (rare) as a plain list under the tiles (audit U8). Each
 * section adds its own entry here and registers its screens in navigation/RootNavigatorScreens.tsx.
 */
export const MANAGE_MENU: ManageMenuItem[] = [
    { key: 'bookings', icon: 'calendar', label: 'ops.menu.bookings', route: 'ManageBookings' },
    // /dashboard/clients «Клиенты» (client card step 1): owner and admin; masters get no entry.
    { key: 'clients', icon: 'people-circle', label: 'clientCard.menu', route: 'ManageClients' },
    // /dashboard/messages «Сообщения»: clients who asked for a person in the booking chat; hidden unless it is on (useMessagesEntry).
    { key: 'messages', icon: 'mail', label: 'clientChat.staff.title', route: 'ManageMessages' },
    // /dashboard/staff: every managing role (getBizContextForManagers).
    { key: 'staff', icon: 'people', label: 'manageStaff.menu.staff', route: 'ManageStaff' },
    // /dashboard/schedule «График» (schedule step 5): the same people as «Сотрудники»; the server answers 503 while the model is off.
    { key: 'schedule', icon: 'time', label: 'teamSchedule.menu', route: 'ManageSchedule' },
    // /dashboard/reception «Ресепшен»: the owner of a business that has it (useReceptionEntry).
    { key: 'reception', icon: 'tablet-portrait', label: 'receptionOwner.title', route: 'ManageReception', roles: ['owner'] },
    { key: 'finance', icon: 'wallet', label: 'ops.menu.finance', route: 'ManageFinance', section: 'finance' },
    // /dashboard/supplies «Закупки»: every managing role; hidden while the server does not have it (useSuppliesEntry).
    { key: 'supplies', icon: 'cart', label: 'manageSupplies.title', route: 'ManageSupplies', section: 'supplies' },
    { key: 'analytics', icon: 'stats-chart', label: 'ops.menu.reports', route: 'ManageAnalytics', section: 'reports' },
    // /dashboard/assistant «Помощник» (AI): every managing role; hidden unless the quota answers enabled (useAssistantEntry).
    { key: 'assistant', icon: 'chatbubbles', label: 'assistant.nav', route: 'ManageAssistant', section: 'assistant' },
    // /dashboard (the website's «Главная»): today's numbers, launch steps and the booking link.
    { key: 'overview', icon: 'speedometer', label: 'ops.menu.overview', route: 'ManageOverview', rare: true },
    { key: 'roleApplications', icon: 'person-add', label: 'ops.menu.roleApplications', route: 'ManageRoleApplications', rare: true },
    { key: 'services', icon: 'list', label: 'catalog.dashboard.nav.services', route: 'ManageServices', rare: true },
    { key: 'branches', icon: 'business', label: 'catalog.dashboard.nav.branches', route: 'ManageBranches', rare: true },
    { key: 'visitPackages', icon: 'pricetags', label: 'ops.menu.visitPackages', route: 'ManageVisitPackages', section: 'visit_packages', rare: true },
    // /dashboard/gift-certificates «Подарочные сертификаты»: the sale on a sum, the remainders, refunds.
    { key: 'giftCertificates', icon: 'gift', label: 'certificates.title', route: 'ManageGiftCertificates', section: 'gift_certificates', rare: true },
    // /dashboard/settings: the owner (or a super admin) only.
    { key: 'settings', icon: 'settings', label: 'catalog.dashboard.nav.settings', route: 'ManageSettings', roles: ['owner'], rare: true },
    // /dashboard/billing: owner and admin see the plan; only the owner changes it (the server decides).
    { key: 'billing', icon: 'card', label: 'billing.menu', route: 'ManageBilling', rare: true },
];

export function manageMenuFor(role: Business['role']): ManageMenuItem[] {
    return MANAGE_MENU.filter((item) => !item.roles || (role ? item.roles.includes(role) : false));
}
