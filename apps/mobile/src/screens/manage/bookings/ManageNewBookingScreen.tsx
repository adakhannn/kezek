import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import Screen from '../../../components/ui/Screen';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import QuickDeskTab from './QuickDeskTab';
import { useBookingsWorkspace } from './useBookingsWorkspace';

/** «Новая запись»: the owner books a client who called or came, as the website's button does. Back returns to «Записи». */
export default function ManageNewBookingScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageNewBooking'>>();
    const { t } = useLanguage();
    const { business, options, canBook, staffNotes, timezone } = useBookingsWorkspace(params);

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready || options.isLoading) return <ScreenSkeleton testID="manage-new-booking-loading" />;
    if (options.error || !options.data) return <LoadError screen title={t('ops.bookings.optionsError')} onRetry={() => void options.refetch()} />;
    // The form cannot be filled yet: the launch steps instead of it, as on the website.
    if (!canBook) {
        return (
            <Screen testID="manage-new-booking-not-ready">
                <EmptyState
                    icon="calendar-outline"
                    title={t('ops.bookings.new.notReady.title')}
                    message={t('ops.bookings.new.notReady.text')}
                    action={(
                        <Button
                            title={t('ops.bookings.new.notReady.action')}
                            onPress={() => navigation.navigate('ManageOverview', { bizId: params.bizId, bizName: params.bizName, tz: params.tz })}
                            fullWidth
                            testID="manage-new-booking-steps"
                        />
                    )}
                />
            </Screen>
        );
    }

    return <QuickDeskTab bizId={params.bizId} timezone={timezone} options={options.data} staffNotes={staffNotes} />;
}
