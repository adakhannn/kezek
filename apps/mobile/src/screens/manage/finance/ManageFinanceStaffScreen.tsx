import { useEffect } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import type { RootStackParamList } from '../../../navigation/types';
import { ScreenSkeleton } from '../opsKit/ui';

/**
 * The old route of one master's finance stats. The owner reached the same report two ways (Finance →
 * master, and Staff → master → Finance → Statistics) with two screens that drifted apart; there is
 * one screen now, ManageStaffFinanceStats. This route only replaces itself with it, so a stack or
 * an old link that still names it lands on the same screen.
 */
export default function ManageFinanceStaffScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageFinanceStaff'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageFinanceStaff'>>();

    useEffect(() => {
        navigation.replace('ManageStaffFinanceStats', {
            bizId: params.bizId,
            bizName: params.bizName,
            tz: params.tz ?? null,
            staffId: params.staffId,
            staffName: params.staffName ?? undefined,
        });
    }, [navigation, params]);

    return <ScreenSkeleton testID="manage-finance-staff-redirect" />;
}
