import { useQuery } from '@tanstack/react-query';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { supabase } from '../../../lib/supabase';
import type { RootStackParamList } from '../../../navigation/types';
import { clientCardRef, clientKeyOf } from './clientsData';

/*
 * The master's way into a client card (client card step 2): from their own booking or a shift line with a
 * booking. The master's session reads their own bookings (RLS «bookings_read_scope»), so the client key is
 * built here the same way as in the business cabinet; the server decides whether the master may see the card
 * (only clients with a booking to them) and answers 403 otherwise.
 */

export type BookingClient = { bizId: string; key: string | null };

export async function fetchBookingClient(bookingId: string): Promise<BookingClient | null> {
    const { data, error } = await supabase
        .from('bookings')
        .select('id, biz_id, client_id, client_phone')
        .eq('id', bookingId)
        .maybeSingle();
    if (error) throw error;
    const row = data as { biz_id: string | null; client_id: string | null; client_phone: string | null } | null;
    if (!row?.biz_id) return null;
    return { bizId: row.biz_id, key: clientKeyOf({ client_id: row.client_id ?? null, client_phone: row.client_phone ?? null }) };
}

/** The client of one booking, for an entry row that shows whether a card exists. */
export function useBookingClient(bookingId: string | null | undefined) {
    return useQuery({
        queryKey: ['booking-client', bookingId],
        queryFn: () => fetchBookingClient(bookingId as string),
        enabled: !!bookingId,
        staleTime: 5 * 60_000,
    });
}

type Navigation = Pick<NativeStackNavigationProp<RootStackParamList>, 'navigate'>;

/** Opens the card of a booking's client; the phone of a guest stays out of the route (an in-memory reference). */
export function openClientCardOf(navigation: Navigation, client: { bizId: string; key: string }, extra: { bookingId?: string; tz?: string | null; bizName?: string }) {
    navigation.navigate('ManageClientCard', {
        bizId: client.bizId,
        ...(extra.bizName ? { bizName: extra.bizName } : {}),
        tz: extra.tz ?? null,
        clientRef: clientCardRef(client.key),
        ...(extra.bookingId ? { bookingId: extra.bookingId } : {}),
    });
}
