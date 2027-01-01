import { useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useOpenCancelRequests } from '../components/bookingCancelRequests';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import Screen from '../components/ui/Screen';
import { SkeletonBlock, SkeletonCard, SkeletonList } from '../components/ui/Skeleton';
import { useOpenShare } from '../hooks/useOpenShare';
import { useOwnQr } from '../hooks/useOwnQr';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { RootStackParamList } from '../navigation/types';
import { usePinnedNotes } from './manage/clients/clientNotes';
import { useBusinessSections } from './manage/sections/useBusinessSections';
import StaffQueueBlock from './queue/StaffQueueBlock';
import { useUnsentShift } from './shiftQuick/useUnsentShift';
import { useOwnVisit } from './staff/ownVisit';
import { StaffBusinessPicker } from './staff/StaffBusinessPicker';
import { StaffScreenSections } from './staff/StaffScreenSections';
import { useStaffScreenData } from './staff/useStaffScreenData';
import { useStaffServices } from './staff/useStaffServices';
import { suppliesEntrySubtitle } from './supplies/suppliesEntryText';
import { useSuppliesEntry } from './supplies/useSuppliesEntry';

type StaffScreenNavigationProp = NativeStackNavigationProp<RootStackParamList>;

export default function StaffScreen() {
    const navigation = useNavigation<StaffScreenNavigationProp>();
    const { t } = useLanguage();
    const {
        staffInfo,
        staffRecords,
        needsSelection,
        selectStaff,
        tab,
        setTab,
        bookings,
        loadError,
        isLoading,
        refreshing,
        onRefresh,
    } = useStaffScreenData();
    const staffServices = useStaffServices(staffInfo?.id);
    const supplies = useSuppliesEntry(staffInfo?.id ? { kind: 'staff', staffId: staffInfo.id } : null);
    // «Закупки» switched off by the owner (docs/BUSINESS_SECTIONS.md): no entry; unknown yet: not shown either.
    const sections = useBusinessSections(staffInfo?.id ? { staffId: staffInfo.id } : null);
    const suppliesOn = sections.visible('supplies');
    // «Финансы» off: no shift, the master marks his visits in the list below. Unknown yet: the shift stays, it is his main button.
    const financeOff = sections.isOff('finance');
    const unsentShift = useUnsentShift(staffInfo?.id, financeOff);
    const ownVisit = useOwnVisit(staffInfo?.biz_id);
    const openShare = useOpenShare();
    const qr = useOwnQr(staffInfo?.id);
    // «Важно» on the master's own bookings: one pinned-notes call for the bookings loaded.
    const pinned = usePinnedNotes(staffInfo?.biz_id, bookings.bookings.map((booking) => booking.id));
    const asked = new Set(useOpenCancelRequests(staffInfo?.biz_id).map((request) => request.booking_id));
    const [choosingBusiness, setChoosingBusiness] = useState(false);
    const [selectingId, setSelectingId] = useState<string | null>(null);
    const [selectionError, setSelectionError] = useState<string | null>(null);

    const handleSelectBusiness = async (staffId: string) => {
        if (selectingId) return;
        setSelectingId(staffId);
        setSelectionError(null);
        try {
            await selectStaff(staffId);
            setChoosingBusiness(false);
        } catch (error) {
            setSelectionError(getErrorMessage(error, t('staff.workspace.selectError'), t));
        } finally {
            setSelectingId(null);
        }
    };

    if (isLoading) {
        return (
            <Screen tabBar testID="staff-screen-loading">
                <SkeletonBlock width={88} height={88} radius={44} />
                <SkeletonBlock height={52} />
                <SkeletonList rows={3} avatar={false} />
                <SkeletonCard lines={2} />
            </Screen>
        );
    }

    if (loadError) {
        return (
            <Screen tabBar refreshing={refreshing} onRefresh={onRefresh}>
                <ErrorState title={t('staff.workspace.loadError')} onRetry={() => void onRefresh()} />
            </Screen>
        );
    }

    if (needsSelection || (choosingBusiness && staffRecords.length > 1)) {
        return (
            <StaffBusinessPicker
                records={staffRecords}
                currentId={staffInfo?.id ?? null}
                selectingId={selectingId}
                error={selectionError}
                refreshing={refreshing}
                onRefresh={onRefresh}
                onSelect={(staffId) => void handleSelectBusiness(staffId)}
                onCancel={
                    staffInfo
                        ? () => {
                              setChoosingBusiness(false);
                              setSelectionError(null);
                          }
                        : undefined
                }
            />
        );
    }

    if (!staffInfo) {
        return (
            <Screen tabBar refreshing={refreshing} onRefresh={onRefresh}>
                <EmptyState
                    icon="briefcase-outline"
                    title={t('staff.notStaff')}
                    message={t('staff.workspace.notStaffMessage')}
                />
            </Screen>
        );
    }

    return (
        <StaffScreenSections
            staffInfo={staffInfo}
            list={{
                tab,
                onTabChange: setTab,
                bookings: bookings.bookings,
                isLoading: bookings.isLoading,
                error: bookings.error,
                hasMore: bookings.hasMore,
                isLoadingMore: bookings.isLoadingMore,
                onLoadMore: bookings.loadMore,
                onRetry: () => void bookings.refetch(),
                // B1: the master reads their own booking (viewer_role 'staff').
                onOpenBooking: (id) => navigation.navigate('BookingDetails', { id }),
                pinned,
                asked,
                onMarkVisit: financeOff ? ownVisit.mark : undefined,
                marksFrom: financeOff ? sections.financeOffSince : null,
                markingId: ownVisit.markingId,
            }}
            refreshing={refreshing}
            onRefresh={onRefresh}
            onOpenShiftQuick={financeOff ? undefined : () => navigation.navigate('ShiftQuick')}
            onOpenShifts={financeOff ? undefined : () => navigation.navigate('Shifts')}
            unsentShift={unsentShift}
            onOpenSchedule={() => navigation.navigate('StaffSchedule')}
            onOpenShare={() => void openShare.ofMaster()}
            qr={qr}
            onOpenSupplies={supplies.visible && suppliesOn ? () => navigation.navigate('StaffSupplies', { staffId: staffInfo.id }) : undefined}
            suppliesSubtitle={supplies.data ? suppliesEntrySubtitle(supplies.data, t) : undefined}
            onCreateBooking={() => navigation.navigate('StaffCreateBooking')}
            services={staffServices.data}
            queueBlock={(
                <StaffQueueBlock
                    staffInfo={staffInfo}
                    financeOff={financeOff}
                    services={staffServices.data}
                    servicesLoading={staffServices.isLoading}
                    servicesError={!!staffServices.error}
                    onRetryServices={() => void staffServices.refetch()}
                />
            )}
            onChangeBusiness={
                staffRecords.length > 1
                    ? () => {
                          setSelectionError(null);
                          setChoosingBusiness(true);
                      }
                    : undefined
            }
        />
    );
}
