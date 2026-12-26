import { useEffect } from 'react';
import { Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { CancelReason } from '@core-domain/booking';

import { useCancelReason } from '../components/CancelReasonSheet';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import Screen from '../components/ui/Screen';
import { SkeletonCard, SkeletonList } from '../components/ui/Skeleton';
import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { useNow } from '../hooks/useNow';
import { useScreenFocused } from '../hooks/useScreenFocused';
import { useLanguage, type MobileI18nKey } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { openWebAsCurrentUser } from '../lib/webLinks';
import type { RootStackParamList } from '../navigation/types';
import { DashboardScreenSections } from './dashboard/DashboardScreenSections';
import { useAssistantEntry } from './manage/assistant/useAssistantEntry';
import { ensureCurrentBusiness } from './manage/currentBusiness';
import { MANAGE_MENU, type ManageRoute, type ManageRouteParams } from './manage/manageMenu';
import { useMessagesEntry } from './manage/messages/useMessagesEntry';
import { openLaunchTarget } from './manage/overview/launchNav';
import { launchTold, type LaunchStepTarget } from './manage/overview/overviewData';
import { useOverview } from './manage/overview/useOverview';
import { useReceptionEntry } from './manage/reception/useReception';
import { useBusinessSections } from './manage/sections/useBusinessSections';
import type { ManagerBooking, ManagerBookingAction } from './dashboard/types';
import { useDashboardScreenData } from './dashboard/useDashboardScreenData';
import { useSuppliesEntry } from './supplies/useSuppliesEntry';

const ACTION_DONE: Record<ManagerBookingAction, MobileI18nKey> = {
    confirm: 'manager.action.confirmed',
    cancel: 'manager.action.cancelled',
    attended: 'manager.action.markedAttended',
    no_show: 'manager.action.markedNoShow',
};

export default function DashboardScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { askReason, sheet } = useCancelReason();
    const { showToast } = useToast();
    const { now } = useNow();
    const data = useDashboardScreenData();
    const supplies = useSuppliesEntry(data.business && data.isOwner ? { kind: 'manager', bizId: data.business.id } : null);
    const assistant = useAssistantEntry(data.business && data.isOwner ? data.business.id : null);
    const clientMessages = useMessagesEntry(data.business && data.isOwner ? data.business.id : null);
    const reception = useReceptionEntry(data.business && data.isOwner ? data.business.id : null);
    const sections = useBusinessSections(data.business && data.isOwner ? { bizId: data.business.id } : null);
    // Whether anybody can be booked yet. Asked only while today is empty: a business with visits today is set up.
    const quietDay = !data.bookingsLoading && !data.bookingsError && data.bookings.length === 0;
    const overview = useOverview(data.business && data.isOwner ? data.business.id : null, { enabled: quietDay, rereadUntil: 'bookable', choose: false });
    const quiet = data.bookings.length === 0 ? overview.data : undefined;
    const setup = quiet && !quiet.launchChecklist.bookable ? quiet.launchChecklist : null;
    // Clients can book and nobody has come yet: the link to send takes the place of the steps until somebody does, as on «Сводка».
    const firstLink = quiet?.launchChecklist.bookable && quiet.hadClients === false ? quiet.bookingLink ?? null : null;
    const focused = useScreenFocused();
    const seenLinkOf = firstLink && focused ? data.business?.id : undefined;
    useEffect(() => { if (seenLinkOf) launchTold(seenLinkOf); }, [seenLinkOf]);
    // Entries the server decides: «Закупки» while the feature is off, «Помощник» unless its quota says enabled, «Ресепшен»
    // unless the business has it, and the sections the owner switched off (docs/BUSINESS_SECTIONS.md).
    const hiddenMenuKeys = [
        ...(supplies.visible ? [] : ['supplies']),
        ...(assistant.visible ? [] : ['assistant']),
        ...(clientMessages.visible ? [] : ['messages']),
        ...(reception.visible ? [] : ['reception']),
        ...MANAGE_MENU.filter((item) => item.section && !sections.visible(item.section)).map((item) => item.key),
    ];

    // The shape of the hub while the businesses load: the business card, the section tiles, the list.
    if (data.isLoading) {
        return (
            <Screen tabBar testID="dashboard-loading">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={4} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }

    if (data.loadError) {
        return (
            <Screen tabBar refreshing={data.refreshing} onRefresh={data.onRefresh}>
                <ErrorState
                    title={t('staff.dashboard.loadError')}
                    message={t('staff.checkConnection')}
                    retryLabel={t('staff.retry')}
                    onRetry={() => void data.onRefresh()}
                />
            </Screen>
        );
    }

    if (!data.isOwner) {
        return (
            <Screen tabBar refreshing={data.refreshing} onRefresh={data.onRefresh}>
                <EmptyState
                    icon="business-outline"
                    title={t('staff.dashboard.notOwnerTitle')}
                    message={t('staff.dashboard.notOwnerMessage')}
                />
            </Screen>
        );
    }

    const openWebDashboard = async () => {
        try {
            await openWebAsCurrentUser('/select-business');
        } catch {
            Alert.alert(
                t('staff.dashboard.webErrorTitle'),
                t('staff.dashboard.webErrorMessage'),
            );
        }
    };

    // A management section works on the web cabinet's current business: the one chosen here is
    // made current first, so the screen and the website act on the same business.
    const openManage = async (manageRoute: ManageRoute) => {
        const business = data.business;
        if (!business) return;
        try {
            await ensureCurrentBusiness(business.id);
            const params: ManageRouteParams = { bizId: business.id, bizName: business.name, tz: business.tz ?? null };
            // Every ManageRoute takes exactly ManageRouteParams (see manageMenu.ts).
            (navigation.navigate as (route: ManageRoute, routeParams: ManageRouteParams) => void)(manageRoute, params);
        } catch (error) {
            showToast(getErrorMessage(error, t('manager.manage.selectError'), t), 'error');
        }
    };

    const openSetupStep = async (target: LaunchStepTarget) => {
        const business = data.business;
        if (!business) return;
        try {
            await ensureCurrentBusiness(business.id);
            openLaunchTarget(navigation, { bizId: business.id, bizName: business.name, tz: business.tz ?? null }, target);
        } catch (error) {
            showToast(getErrorMessage(error, t('manager.manage.selectError'), t), 'error');
        }
    };

    // Cancelling and marking attendance cannot be undone in the app: both ask first, a cancellation also why.
    const handleAction = async (booking: ManagerBooking, action: ManagerBookingAction) => {
        let reason: CancelReason | undefined;
        if (action === 'cancel') {
            const given = await askReason();
            if (!given) return;
            reason = given;
        } else if (action === 'attended' || action === 'no_show') {
            const accepted = await confirm({
                title: t('manager.attendanceConfirm.title'),
                message: t(action === 'attended' ? 'manager.attendanceConfirm.attended' : 'manager.attendanceConfirm.noShow'),
                confirmLabel: t(action === 'attended' ? 'manager.action.attended' : 'manager.action.noShow'),
                cancelLabel: t('manager.attendanceConfirm.back'),
                variant: action === 'no_show' ? 'danger' : undefined,
            });
            if (!accepted) return;
        }
        try {
            await data.runAction(booking.id, action, reason);
            showToast(t(ACTION_DONE[action]), 'success');
        } catch (error) {
            showToast(getErrorMessage(error, t('manager.action.error'), t), 'error');
        }
    };

    return (
        <>
            <DashboardScreenSections
                businesses={data.businesses}
                business={data.business}
                onSelectBusiness={(bizId) => {
                    data.selectBusiness(bizId).catch((error: unknown) =>
                        showToast(getErrorMessage(error, t('parity.selectBusiness.error'), t), 'error'));
                }}
                scope={data.scope}
                onScopeChange={data.setScope}
                bookings={data.bookings}
                timezone={data.timezone}
                now={now}
                bookingsLoading={data.bookingsLoading}
                bookingsError={data.bookingsError}
                hasMore={data.hasMore}
                isLoadingMore={data.isLoadingMore}
                onLoadMore={data.loadMore}
                onRetryBookings={data.retryBookings}
                pendingBookingId={data.pendingBookingId}
                onAction={(booking, action) => void handleAction(booking, action)}
                // The business card of the booking, with the owner's / manager's actions.
                onOpenBooking={(id) => {
                    const business = data.business;
                    if (!business) return;
                    navigation.navigate('ManageBookingDetails', {
                        bizId: business.id, bizName: business.name, tz: data.timezone ?? business.tz ?? null, bookingId: id,
                    });
                }}
                onCreateBooking={() => void openManage('ManageNewBooking')}
                setup={setup}
                firstLink={firstLink}
                onOpenSetupStep={(target) => void openSetupStep(target)}
                refreshing={data.refreshing}
                onRefresh={async () => { await Promise.all([data.onRefresh(), sections.refetch(), ...(setup || firstLink || overview.isError ? [overview.refetch()] : [])]); }}
                onOpenWeb={() => void openWebDashboard()}
                onOpenManage={(item) => void openManage(item.route)}
                hiddenMenuKeys={hiddenMenuKeys}
                hiddenSections={sections.canEdit ? sections.hiddenCount : 0}
                onOpenSections={() => void openManage('ManageSections')}
            />
            {sheet}
        </>
    );
}
