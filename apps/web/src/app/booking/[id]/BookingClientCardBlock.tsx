'use client';

import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { ImportantNotesText } from '@/app/dashboard/clients/ImportantNotes';
import { usePinnedNotes } from '@/app/dashboard/clients/usePinnedNotes';

export type BookingClientCardInfo = {
    bizId: string;
    clientId: string | null;
    clientPhone: string | null;
    clientName: string | null;
};

/**
 * The booking page for the business's team (client card step 2): the pinned («Важно») notes of the booking's client
 * and «Карточка клиента», whose note form is linked to this visit. The server decides who sees them: a manager any
 * booking of the business, a master only their own (others get no pins and «Нет доступа» in the card).
 */
export function BookingClientCardBlock({ bookingId, startAt, client }: { bookingId: string; startAt: string; client: BookingClientCardInfo }) {
    const pins = usePinnedNotes(client.bizId, [bookingId]);
    return (
        <div className="space-y-2" data-testid="booking-client-card">
            <ImportantNotesText notes={pins.get(bookingId)} />
            <ClientCardLauncher
                bizId={client.bizId}
                clientId={client.clientId}
                clientPhone={client.clientPhone}
                clientName={client.clientName}
                booking={{ id: bookingId, startAt }}
                asButton
            />
        </div>
    );
}
