import { useRoute, type RouteProp } from '@react-navigation/native';

import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import QuickDeskTab from './QuickDeskTab';
import { useBookingsWorkspace } from './useBookingsWorkspace';

/** «Новая запись»: the owner books a client who called or came, as the website's button does. Back returns to «Записи». */
export default function ManageNewBookingScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageNewBooking'>>();
    const { t } = useLanguage();
    const { business, options, staffNotes, timezone } = useBookingsWorkspace(params);

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready || options.isLoading) return <ScreenSkeleton testID="manage-new-booking-loading" />;
    if (options.error || !options.data) return <LoadError screen title={t('ops.bookings.optionsError')} onRetry={() => void options.refetch()} />;

    return <QuickDeskTab bizId={params.bizId} timezone={timezone} options={options.data} staffNotes={staffNotes} />;
}
