import { formatVisitWhen } from '@shared-client/visitFormat';

import { cancelRequestReason, useOpenCancelRequests } from '../../components/bookingCancelRequests';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import { useLanguage } from '../../i18n';
import { getServiceName } from '../../utils/i18n';

/**
 * «Мастера не смогут принять» (docs/BOOKING_CANCELLATION.md): the visits that wait for a manager's decision, the soonest
 * first, as on the website's bookings page. Nothing is drawn when none do.
 */
export default function OpenCancelRequestsSection({ bizId, timezone, onOpenBooking }: {
    bizId: string;
    timezone: string | null;
    onOpenBooking: (bookingId: string) => void;
}) {
    const { t, locale } = useLanguage();
    const requests = useOpenCancelRequests(bizId).filter((request) => request.can_decide);
    if (requests.length === 0) return null;
    return (
        <Section title={`${t('cancelRequest.listTitle')} (${requests.length})`} testID="cancel-requests">
            <ListGroup>
                {requests.map((request) => {
                    const service = request.service_name_ru
                        ? getServiceName({ name_ru: request.service_name_ru, name_ky: request.service_name_ky, name_en: request.service_name_en }, locale) : null;
                    return (
                        <ListRow
                            key={request.id}
                            icon="alert-circle-outline"
                            iconTone="warning"
                            title={formatVisitWhen(request.start_at, request.end_at, locale, timezone)}
                            subtitle={`${[request.staff_name, service, request.client_name].filter(Boolean).join(' · ')}\n${t('cancelRequest.reason', { reason: cancelRequestReason(request, t) })}`}
                            subtitleNumberOfLines={6}
                            onPress={() => onOpenBooking(request.booking_id)}
                            testID={`cancel-request-${request.booking_id}`}
                        />
                    );
                })}
            </ListGroup>
        </Section>
    );
}
