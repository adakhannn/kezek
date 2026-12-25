import { Alert } from 'react-native';

import type { Translate } from '../../../i18n';
import type { ManageRouteParams } from '../manageMenu';
import { fetchOverview, LAUNCH_STEP_TITLE, nextLaunchStep, type LaunchStepTarget } from './overviewData';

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
 * «Готово. Следующий шаг: …» after a branch, service or staff member is created while the launch
 * checklist is unfinished (the website's LaunchNextStepNotice): reads the same checklist and offers
 * the next step. Nothing is shown when every step is done or the checklist cannot be read.
 */
export async function announceNextLaunchStep(navigation: Navigate, params: ManageRouteParams, t: Translate): Promise<void> {
    let next;
    try {
        next = nextLaunchStep((await fetchOverview(params.bizId)).launchChecklist);
    } catch {
        return;
    }
    if (!next) return;
    const target = next.target;
    Alert.alert(
        t('ops.home.launch.next.alertTitle'),
        t('ops.home.launch.next.alertMessage', { step: t(LAUNCH_STEP_TITLE[next.key]) }),
        [
            { text: t('ops.home.launch.next.later'), style: 'cancel' },
            { text: t('ops.home.launch.next.go'), onPress: () => openLaunchTarget(navigation, params, target) },
        ],
    );
}
