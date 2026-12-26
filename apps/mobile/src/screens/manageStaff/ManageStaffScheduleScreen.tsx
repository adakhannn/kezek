import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import BookingsToDecideSection from '../../components/BookingsToDecideSection';
import ErrorState from '../../components/ui/ErrorState';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { useLaunchGuide } from '../manage/overview/launchNav';
import { fetchScheduleContext } from './api';
import { staffErrorMessage } from './errors';
import { ExplicitScheduleEditor } from './ExplicitScheduleEditor';
import { staffQueryKeys } from './queryKeys';

/** /dashboard/staff/[id]/schedule: the published schedule of one master and the days off work. */
export default function ManageStaffScheduleScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageStaffSchedule'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageStaffSchedule'>>();
    const guide = useLaunchGuide(navigation, { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null });
    const { t } = useLanguage();
    const tz = resolveBusinessTimeZone(params.tz);
    const context = useQuery({
        queryKey: staffQueryKeys.schedule(params.bizId, params.staffId),
        queryFn: () => fetchScheduleContext(params.bizId, params.staffId),
    });

    if (context.isLoading) {
        return (
            <Screen>
                <SkeletonCard lines={2} />
                <SkeletonCard lines={4} />
            </Screen>
        );
    }
    if (!context.data) {
        return (
            <Screen>
                <ErrorState
                    title={t('manageStaff.loadError')}
                    message={staffErrorMessage(context.error, t('staff.checkConnection'), t)}
                    onRetry={() => void context.refetch()}
                />
            </Screen>
        );
    }

    const { staff, branches, business } = context.data;
    const intro = [staff.full_name, business.name || params.bizName || t('manageStaff.staff.schedule.biz.defaultName'), business.city]
        .filter(Boolean)
        .join(' · ');

    return (
        <Screen
            keyboard
            refreshing={context.isRefetching}
            onRefresh={() => void context.refetch()}
            testID="manage-staff-schedule"
        >
            {/* The header says "Расписание": one muted line with the person and the business. */}
            <ScreenIntro>{intro}</ScreenIntro>
            <BookingsToDecideSection bizId={params.bizId} staffId={staff.id} timezone={tz} />
            <ExplicitScheduleEditor
                key={context.dataUpdatedAt}
                bizId={params.bizId}
                staffId={staff.id}
                branches={branches}
                homeBranchId={staff.branch_id}
                onSaved={() => void guide()}
            />
        </Screen>
    );
}
