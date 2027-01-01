import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import BookingLayoutClient, { type BookingVisitService } from './BookingLayoutClient';
import NotFoundMessage from './NotFoundMessage';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { holdsBookingBranch } from '@/lib/administrator/branchHeld';
import { publicCancellation, publicMove, readBookingCancellation, readBookingHistory, readBookingMove } from '@/lib/bookingHistoryService';
import { agreedPrice } from '@/lib/bookingPrice';
import { receiptSalon } from '@/lib/bookingReceipt';
import { visitContacts, type BranchContactFields, type PublicContactFields } from '@/lib/businessContacts';
import { getUserAndReadAhead } from '@/lib/callerAhead';
import { logError } from '@/lib/log';
import { canWaitForDecision, readBookingDayClosed } from '@/lib/scheduling/bookingDayClosed';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { createSupabaseAnonClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('booking.meta.title') };
}

type ServiceRow = {
    id?: string | null;
    name_ru?: string | null;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min?: number | null;
    price_from?: number | null;
    price_to?: number | null;
};

type BookingServiceRow = {
    service_id?: string | null;
    order_index?: number | null;
    duration_min: number | null;
    price_from?: number | null;
    price_to?: number | null;
    service?: ServiceRow | ServiceRow[] | null;
};

function single<T>(value: T | T[] | null | undefined): T | null {
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
}

function finiteOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The reason and the history are extras of the page: a failed read is logged and the booking is still shown. */
async function optional<T>(step: string, bookingId: string, read: () => Promise<T>): Promise<T | null> {
    try {
        return await read();
    } catch (error) {
        logError('BookingPage', step, { bookingId, error });
        return null;
    }
}

/** The list of bookings the reader of the team came from: the owner's or the master's; null for anybody else (the platform). */
async function bookingListOf(userId: string, bizId: string): Promise<string | null> {
    const admin = getServiceClient();
    if (await isBusinessOwner({ admin, userId, bizId })) return '/dashboard/bookings';
    const { data, error } = await admin.from('staff').select('id').eq('biz_id', bizId).eq('user_id', userId).limit(1);
    if (error) throw error;
    return data?.length ? '/staff/bookings' : null;
}

/** RLS shows a booking to its client, to the team of the business and to a super admin. */
async function readBooking(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, id: string) {
    return supabase
        .from('bookings')
        .select(`
      id,status,source,start_at,end_at,promotion_applied,subscription_applied,client_id,client_name,for_other,client_phone,client_note,biz_id,branch_id,staff_id,service_id,price_from,price_to,
      services:services!bookings_service_id_fkey(id, name_ru, name_ky, name_en, duration_min, price_from, price_to),
      staff:staff!bookings_staff_id_fkey(full_name, avatar_url),
      biz:businesses!bookings_biz_id_fkey(tz, name, slug, phones, contact_phone, contact_whatsapp),
      branch:branches!bookings_branch_id_fkey(name, address, lat, lon, contact_phone, contact_whatsapp, inherit_business_contacts),
      booking_services (
        service_id,
        order_index,
        duration_min,
        price_from,
        price_to,
        service:services (id, name_ru, name_ky, name_en, duration_min, price_from, price_to)
      ),
      reviews:reviews(id, rating, comment)
    `)
        .eq('id', id)
        .maybeSingle();
}

export default async function BookingPage({
                                              params,
                                              searchParams,
                                          }: {
    params: Promise<{ id: string }>;
    searchParams?: Promise<{ created?: string | string[] }>;
}) {
    const {id} = await params;
    // The booking flow lands here with ?created=1: «Вы записаны» above the details.
    const created = (await searchParams)?.created === '1';

    const supabase = await createSupabaseServerClient();
    const { data: { user }, ahead } = await getUserAndReadAhead(supabase, () => readBooking(supabase, id));

    // Guests use a narrow UUID-based receipt RPC, never a privileged table client. So does a session that was ended on another device: the
    // database answers its token for up to an hour more, and what it has answered is not shown.
    if (!user) return <FallbackBooking id={id} created={created}/>;
    const { data, error } = ahead ?? await readBooking(supabase, id);

    // FE-08: a failed read is an error, not "booking not found".
    if (error) {
        logError('BookingPage', 'Failed to load booking', { bookingId: id, error });
        return <LoadFailedNotice page />;
    }

    if (!data) {
        // The links of team messages land here: an administrator of the branch works in their own card, without sums.
        if (await optional('Failed to check the administrator', id, () => holdsBookingBranch(getServiceClient(), user.id, id))) {
            redirect(`/administrator/booking/${id}`);
        }
        return <FallbackBooking id={id} created={created}/>;
    }

    const primaryService = single(data.services as ServiceRow | ServiceRow[] | null);
    const complexServicesRaw = (Array.isArray(data.booking_services) ? data.booking_services : []) as BookingServiceRow[];
    const complexServices = [...complexServicesRaw].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));

    const services: BookingVisitService[] | null =
        complexServices.length > 0
            ? complexServices.map((bs) => {
                  const service = single(bs.service);
                  return {
                      id: service?.id ?? bs.service_id ?? null,
                      name_ru: service?.name_ru ?? '',
                      name_ky: service?.name_ky ?? null,
                      name_en: service?.name_en ?? null,
                      duration_min: typeof bs.duration_min === 'number' ? bs.duration_min : service?.duration_min ?? null,
                      ...agreedPrice(bs, service),
                  };
              })
            : primaryService
            ? [
                  {
                      id: primaryService.id ?? data.service_id ?? null,
                      name_ru: primaryService.name_ru ?? '',
                      name_ky: primaryService.name_ky ?? null,
                      name_en: primaryService.name_en ?? null,
                      duration_min: primaryService.duration_min ?? null,
                      ...agreedPrice(data, primaryService),
                  },
              ]
            : null;
    const master = single(data.staff as { full_name?: string | null; avatar_url?: string | null } | null);
    const biz = single(data.biz as (PublicContactFields & { tz?: string | null; name?: string | null; slug?: string | null; phones?: string[] | null }) | null);
    const branch = single(data.branch as (BranchContactFields & { name?: string | null; address?: string | null; lat?: number | null; lon?: number | null }) | null);
    const contacts = visitContacts(biz, branch);
    const review = single(data.reviews as { id: string; rating: number; comment: string | null } | null);
    // RLS also lets the business's staff read the booking; only its client gets the client's actions.
    const viewer = user.id === data.client_id ? 'client' : 'staff';
    const [cancellation, history, move, dayClosed, teamList] = await Promise.all([
        viewer === 'client' && data.status === 'cancelled'
            ? optional('Failed to load the cancellation', id, async () => publicCancellation(await readBookingCancellation(getServiceClient(), id)))
            : null,
        viewer === 'staff'
            ? optional('Failed to load the history', id, () => readBookingHistory(getServiceClient(), id, user.id))
            : null,
        viewer === 'client' && data.status === 'confirmed'
            ? optional('Failed to load the move', id, async () => publicMove(await readBookingMove(getServiceClient(), id)))
            : null,
        // «Закрыть и решить позже»: the client is not told «Подтверждено» for a day the master or the branch does not work.
        viewer === 'client' && canWaitForDecision(data.status, data.start_at)
            ? optional('Failed to check the closed day', id, () => readBookingDayClosed(getServiceClient(), id))
            : null,
        viewer === 'staff' && data.biz_id
            ? optional('Failed to find the list of the reader', id, () => bookingListOf(user.id, String(data.biz_id)))
            : null,
    ]);

    return (
            <BookingLayoutClient
                bookingId={data.id}
                services={services}
                masterName={master?.full_name ?? '—'}
                masterAvatarUrl={master?.avatar_url ?? null}
                visitorName={viewer === 'client' && data.for_other ? data.client_name : null}
                clientNote={data.client_note}
                startAt={new Date(data.start_at)}
                endAt={data.end_at ? new Date(data.end_at) : null}
                status={data.status}
                branch={branch ? { name: branch.name ?? null, address: branch.address ?? null, lat: finiteOrNull(branch.lat), lon: finiteOrNull(branch.lon) } : null}
                promotionApplied={data.promotion_applied as Record<string, unknown> | null}
                subscriptionApplied={data.subscription_applied as Record<string, unknown> | null}
                timeZone={biz?.tz ?? null}
                viewer={viewer}
                clientId={viewer === 'client' ? user.id : null}
                walkIn={data.source === 'walk_in'}
                created={created}
                salonName={biz?.name ?? null}
                salonSlug={biz?.slug ?? null}
                phone={contacts.phone}
                whatsapp={contacts.whatsapp}
                ids={{ bizId: data.biz_id ?? null, branchId: data.branch_id ?? null, staffId: data.staff_id ?? null }}
                review={viewer === 'client' ? review : null}
                clientCard={viewer === 'staff' && data.biz_id
                    ? { bizId: data.biz_id, clientId: data.client_id ?? null, clientPhone: data.client_phone ?? null, clientName: data.client_name ?? null }
                    : null}
                cancellation={cancellation}
                history={history}
                move={move}
                dayClosed={dayClosed === true}
                teamList={teamList}
            />
    );
}

/** Made without an account and with a phone: cancel_booking_by_guest will take the end of the phone. Only yes or no leaves the server. */
async function madeByGuest(id: string): Promise<boolean> {
    const { data, error } = await getServiceClient().from('bookings').select('client_id, client_phone').eq('id', id).maybeSingle();
    if (error) throw error;
    return Boolean(data && !data.client_id && data.client_phone);
}

/** The receipt for whoever has the link and may not read the booking itself. */
async function FallbackBooking({ id, created }: { id: string; created: boolean }) {
    const { data, error } = await createSupabaseAnonClient().rpc('booking_receipt_public', { p_id: id });
    if (error) {
        logError('BookingPage', 'Failed to load booking receipt', { bookingId: id, error });
        return <LoadFailedNotice page />;
    }
    if (!data || data.length === 0) {
        return (
                <div className="mx-auto flex min-h-[60vh] w-full max-w-[28rem] items-center justify-center px-4 py-12">
                    <NotFoundMessage />
                </div>
        );
    }

    const row = data[0];
    const [cancelled, move, dayClosed, guestMayCancel] = await Promise.all([
        row.status === 'cancelled'
            ? optional('Failed to load the cancellation', id, () => readBookingCancellation(getServiceClient(), id))
            : null,
        row.status === 'confirmed'
            ? optional('Failed to load the move', id, async () => publicMove(await readBookingMove(getServiceClient(), id)))
            : null,
        canWaitForDecision(row.status, row.start_at)
            ? optional('Failed to check the closed day', id, () => readBookingDayClosed(getServiceClient(), id))
            : null,
        row.status === 'hold' || row.status === 'confirmed' ? optional('Failed to check who booked', id, () => madeByGuest(id)) : null,
    ]);
    // A guest has only this page: it names the salon, the address and the phone, as the salon's own page does.
    const salon = receiptSalon(row);
    const branch = salon?.branch ?? null;
    const contacts = visitContacts(salon, branch);

    return (
            <BookingLayoutClient
                bookingId={id}
                services={Array.isArray(row.services) ? (row.services as BookingVisitService[]) : null}
                masterName={row.staff_name}
                startAt={new Date(row.start_at)}
                endAt={row.end_at ? new Date(row.end_at) : null}
                status={row.status}
                branch={branch ? { name: branch.name ?? null, address: branch.address ?? null, lat: finiteOrNull(branch.lat), lon: finiteOrNull(branch.lon) } : null}
                timeZone={row.tz ?? null}
                viewer="guest"
                guestMayCancel={guestMayCancel === true}
                created={created}
                cancellation={publicCancellation(cancelled)}
                salonName={salon?.name ?? null}
                salonSlug={salon?.slug ?? cancelled?.bizSlug ?? null}
                phone={contacts.phone}
                whatsapp={contacts.whatsapp}
                move={move}
                dayClosed={dayClosed === true}
            />
    );
}
