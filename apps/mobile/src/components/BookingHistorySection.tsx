import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { bookingActorRole, bookingEventReason, bookingEventVia } from '@shared-client/bookingHistory';
import type { BookingHistoryDto, BookingHistoryEventDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import { apiRequest } from '../lib/api';
import { ListGroup } from './ui/ListRow';
import Section from './ui/Section';

export const bookingHistoryKey = (bookingId: string) => ['booking-history', bookingId] as const;

export async function fetchBookingHistory(bookingId: string): Promise<BookingHistoryDto> {
    const response = await apiRequest<{ ok?: boolean; data?: BookingHistoryDto }>(`/api/bookings/${encodeURIComponent(bookingId)}/history`);
    if (!response?.ok || !response.data || !Array.isArray(response.data.events)) throw new Error('Unexpected booking history response');
    return response.data;
}

/**
 * «История записи» for the team (docs/BOOKING_CANCELLATION.md), the same lines as the website: what changed, who did it
 * and why. Nothing is shown until it is read, or when it cannot be (an older server, no access): the visit stands without it.
 */
export default function BookingHistorySection({ bookingId, timezone }: { bookingId: string; timezone?: string | null }) {
    const { t, locale } = useLanguage();
    const { data } = useQuery({ queryKey: bookingHistoryKey(bookingId), queryFn: () => fetchBookingHistory(bookingId), retry: 1 });
    if (!data) return null;

    const when = (iso: string) => formatVisitWhen(iso, null, locale, timezone);
    // A move by the business may change the time and the master at once.
    const changes = (event: BookingHistoryEventDto): string[] => [
        event.kind === 'moved' && event.old_start_at && event.new_start_at ? `${when(event.old_start_at)} → ${when(event.new_start_at)}` : '',
        (event.kind === 'moved' || event.kind === 'staff_changed') && event.new_staff_name ? [event.old_staff_name, event.new_staff_name].filter(Boolean).join(' → ') : '',
    ].filter(Boolean);
    // «Клиент пришёл» for a mark, «Исправлено на «Выполнено»» when the owner changed it afterwards.
    const what = (event: BookingHistoryEventDto): string => event.correction && (event.kind === 'attended' || event.kind === 'no_show')
        ? t(`bookingHistory.corrected.${event.kind}`) : t(`bookingHistory.kind.${event.kind}`);
    const note = (event: BookingHistoryEventDto): string => {
        const role = t(`bookingHistory.actor.${bookingActorRole(event.actor_role)}`);
        const via = bookingEventVia(event);
        const reason = bookingEventReason(event);
        const reasonText = reason?.kind === 'text' ? reason.text
            : reason?.kind === 'code' ? t(event.kind === 'cancel_requested' && reason.code === 'master_unavailable' ? 'cancelRequest.askReason' : `cancelReason.${reason.code}`)
            : reason ? t('bookingHistory.reasonNotStated') : null;
        return [event.actor_name ? `${event.actor_name}, ${role}` : role, via ? t(`bookingHistory.via.${via}`) : null, reasonText,
            event.client_told ? t('bookingHistory.clientTold') : null, event.after_move ? t('bookingHistory.afterMove') : null]
            .filter(Boolean).join(' · ');
    };

    return (
        <Section title={t('bookingHistory.title')} testID="booking-history">
            <ListGroup>
                <View style={styles.row} accessible>
                    <Text style={styles.what}>{t('bookingHistory.created')}</Text>
                    <Text style={styles.who}>{when(data.created_at)}</Text>
                </View>
                {data.events.map((event) => {
                    return (
                        <View key={event.id} style={styles.row} accessible testID="booking-history-event">
                            <Text style={styles.what}>{what(event)}</Text>
                            {changes(event).map((line) => <Text key={line} style={styles.changed}>{line}</Text>)}
                            <Text style={styles.who}>{note(event)}</Text>
                            <Text style={styles.who}>{when(event.at)}</Text>
                        </View>
                    );
                })}
            </ListGroup>
        </Section>
    );
}

const styles = StyleSheet.create({
    row: { paddingVertical: space.md, gap: space.xxs },
    what: { ...typeScale.bodyStrong, color: colors.text.primary },
    changed: { ...typeScale.callout, color: colors.text.primary },
    who: { ...typeScale.caption, color: colors.text.secondary },
});
