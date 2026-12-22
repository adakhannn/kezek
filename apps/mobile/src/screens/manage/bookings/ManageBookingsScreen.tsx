import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import BookingsWorkspace from './BookingsWorkspace';
import { useBookingsWorkspace } from './useBookingsWorkspace';

/** The website's /dashboard/bookings; a queue push (docs/WALK_IN_QUEUE.md §7) opens it on «Очередь». */
export default function ManageBookingsScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBookings'>>();
    const { t } = useLanguage();
    const { business, options, staffNotes, timezone } = useBookingsWorkspace(params);

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready || options.isLoading) return <ScreenSkeleton testID="manage-bookings-loading" />;
    if (options.error || !options.data) return <LoadError screen title={t('ops.bookings.optionsError')} onRetry={() => void options.refetch()} />;

    return (
        <BookingsWorkspace
            bizId={params.bizId}
            timezone={timezone}
            options={options.data}
            staffNotes={staffNotes}
            initialTab={params.tab}
            onCreate={() => navigation.navigate('ManageNewBooking', { bizId: params.bizId, bizName: params.bizName, tz: params.tz })}
        />
    );
}
