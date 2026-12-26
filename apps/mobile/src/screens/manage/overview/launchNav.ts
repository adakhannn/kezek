import { useQueryClient } from '@tanstack/react-query';
import { launchPlan } from '@shared-client/launchSteps';

import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage } from '../../../i18n';
import type { ManageRouteParams } from '../manageMenu';
import { fetchOverview, isLaunching, launchStepText, launchTold, type DashboardOverview, type LaunchStepTarget } from './overviewData';
import { useShareBookingLink } from './useShareBookingLink';

/** The navigation calls the launch links need; screens pass their own navigation object. */
type Navigate = { navigate: (...args: never[]) => void };

/** Opens the app screen of a launch checklist step (the website opens step.href). */
export function openLaunchTarget(navigation: Navigate, params: ManageRouteParams, target: LaunchStepTarget): void {
    const go = navigation.navigate as unknown as (name: string, routeParams?: object) => void;
    switch (target.screen) {
        case 'branchNew': return go('ManageBranchEdit', params);
        case 'branchHours': return go('ManageBranchSchedule', { ...params, branchId: target.id, branchName: target.name ?? undefined });
        case 'serviceNew': return go('ManageServiceEdit', params);
        case 'service': return go('ManageServiceEdit', { ...params, serviceId: target.id });
        case 'staffNew': return go('ManageStaffNew', params);
        case 'staffSchedule': return go('ManageStaffSchedule', { ...params, staffId: target.id, staffName: target.name ?? undefined });
        case 'settings': return go('ManageSettings', params);
        // Telegram and notifications are set in the profile of the Cabinet tab.
        case 'profile': return go('Main', { screen: 'Cabinet', params: { screen: 'Profile' } });
    }
}

/**
 * «Готово. Следующий шаг: …» after a save while a new business is being set up (the website's LaunchGuide): reads the checklist of the home
 * and offers the next step, and once somebody can be booked says so and offers to send the link. A business that takes bookings already is
 * left alone, and nothing is said when the checklist cannot be read.
 */
export function useLaunchGuide(navigation: Navigate, params: ManageRouteParams): () => Promise<void> {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const shareBookingLink = useShareBookingLink();
    const queryClient = useQueryClient();

    return async () => {
        const { bizId } = params;
        if (!isLaunching(bizId)) return;
        let data: DashboardOverview;
        try {
            data = await fetchOverview(bizId);
        } catch {
            return;
        }
        queryClient.setQueryData(['manage-overview', bizId], data);
        const cancelLabel = t('ops.home.launch.next.later');
        const { launchChecklist, bookingLink, bizName } = data;

        if (launchChecklist.bookable) {
            launchTold(bizId);
            if (!bookingLink) return;
            const send = await confirm({
                title: t('ops.home.bookingLink.first.title'),
                message: t('ops.home.launch.next.linkText'),
                confirmLabel: t('ops.home.launch.next.send'),
                cancelLabel,
            });
            if (send) await shareBookingLink(bookingLink, bizName);
            return;
        }
        const { next } = launchPlan(launchChecklist);
        if (!next) return;
        const { title, hint, action } = launchStepText(next);
        const go = await confirm({
            title: t('ops.home.launch.next.title', { step: t(title) }),
            message: t(hint.key, hint.params),
            confirmLabel: t(action),
            cancelLabel,
        });
        if (go) openLaunchTarget(navigation, params, next.target);
    };
}
