import { useEffect } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import Screen from '../../components/ui/Screen';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../lib/supabase';
import type { RootStackParamList } from '../../navigation/types';

export type QueueLinkTarget =
    | { kind: 'staff' }
    | { kind: 'reception'; bizId: string; bizName: string | null; tz: string | null }
    | { kind: 'booking' };

/**
 * Where a «queue_joined» or «queue_here» push leads (a client queued themself, or says «Я у мастера» against «не
 * подошёл», docs/WALK_IN_QUEUE.md §7): the master of the ticket to their workspace with the «Очередь» block, a manager of the business to «Записи» on «Очередь».
 * Anything unreadable falls back to the booking, the screen every build opened for a push before.
 */
export async function resolveQueueLink(bookingId: string, userId: string | null | undefined): Promise<QueueLinkTarget> {
    if (!userId) return { kind: 'booking' };
    try {
        const booking = await supabase.from('bookings').select('id, biz_id, staff_id').eq('id', bookingId).maybeSingle();
        const row = booking.data as { biz_id?: string | null; staff_id?: string | null } | null;
        if (booking.error || !row?.biz_id) return { kind: 'booking' };
        if (row.staff_id) {
            const own = await supabase.from('staff').select('id').eq('id', row.staff_id).eq('user_id', userId).maybeSingle();
            if (!own.error && own.data) return { kind: 'staff' };
        }
        const business = await supabase.from('businesses').select('id, name, tz').eq('id', row.biz_id).maybeSingle();
        const biz = business.data as { name?: string | null; tz?: string | null } | null;
        if (business.error || !biz) return { kind: 'booking' };
        return { kind: 'reception', bizId: row.biz_id, bizName: biz.name ?? null, tz: biz.tz ?? null };
    } catch {
        return { kind: 'booking' };
    }
}

/** kezek://queue/<bookingId>: resolves the push target, then replaces itself with that screen. */
export default function QueueLinkScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'QueueLink'>>();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { user } = useAuth();
    const target = useQuery({
        queryKey: ['queue-link', params.bookingId, user?.id ?? null],
        queryFn: () => resolveQueueLink(params.bookingId, user?.id),
        retry: false,
        gcTime: 0,
    });

    useEffect(() => {
        const data = target.data;
        if (!data) return;
        if (data.kind === 'staff') navigation.replace('Main', { screen: 'Staff' });
        else if (data.kind === 'reception') {
            navigation.replace('ManageBookings', {
                bizId: data.bizId, bizName: data.bizName ?? undefined, tz: data.tz, tab: 'queue',
            });
        } else navigation.replace('BookingDetails', { id: params.bookingId });
    }, [target.data, navigation, params.bookingId]);

    return (
        <Screen testID="queue-link">
            <SkeletonCard lines={2} />
            <SkeletonList rows={2} avatar={false} />
        </Screen>
    );
}
