import { notFound } from 'next/navigation';

import { DeskBookingClient } from './DeskBookingClient';

import { NoDesk } from '@/app/administrator/NoDesk';
import { readDeskBooking } from '@/lib/administrator/desk';
import { administratorPage } from '@/lib/administrator/pageAccess';
import { isUuid } from '@/lib/validation';

export default async function AdministratorBookingPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!isUuid(id)) notFound();
    const { admin, userId, branches } = await administratorPage(`/administrator/booking/${id}`);
    if (branches.length === 0) return <NoDesk />;
    // A booking of another branch is the same «not found» as one that does not exist.
    const booking = await readDeskBooking(admin, branches, id, userId);
    if (!booking) notFound();
    return <DeskBookingClient booking={booking} />;
}
