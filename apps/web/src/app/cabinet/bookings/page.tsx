// apps/web/src/app/cabinet/bookings/page.tsx

import { formatInTimeZone } from 'date-fns-tz';
import type { Metadata } from 'next';
import type { ComponentProps } from 'react';

import ClientCabinet from '../ClientCabinet';

import BookingsPageClient from './BookingsPageClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getUserAndReadAhead } from '@/lib/callerAhead';
import { loadGuestVisit } from '@/lib/homeViewer';
import { logError } from '@/lib/log';
import { pickRebookCandidates, resolveRebookPresets, toRebookVisits, type RebookCandidate, type RebookVisitRow } from '@/lib/rebookCandidates';
import { createSupabaseAnonClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import type { DbClient } from '@/lib/supabaseTypes';
import { TZ } from '@/lib/time';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('cabinet.meta.title', 'Kelchi — личный кабинет') };
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Берём только свои брони (client_id = текущий пользователь): предстоящие и прошедшие сразу. */
function readOwnBookings(supabase: DbClient, userId: string) {
    // Текущее время в нужной TZ как ISO (с оффсетом)
    const nowISO = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");

    // Исключаем отменённые из предстоящих
    // Предстоящие брони - записи, которые еще не закончились (end_at >= now)
    const upcoming = supabase
        .from('bookings')
        .select(`
      id, status, source, start_at, end_at, promotion_applied, subscription_applied,
      service_id, staff_id, branch_id, biz_id,
      booking_services (duration_min, service:services (id, name_ru, name_ky, name_en, duration_min)),
      services:services!bookings_service_id_fkey ( id, name_ru, name_ky, name_en, duration_min ),
      staff:staff!bookings_staff_id_fkey ( id, full_name ),
      branches:branches!bookings_branch_id_fkey ( id, name, lat, lon, address ),
      businesses:businesses!bookings_biz_id_fkey ( id, name, slug, tz ),
      reviews:reviews ( id, rating, comment )
    `)
        .eq('client_id', userId)
        .in('status', ['hold', 'confirmed'])
        .gte('end_at', nowISO)
        .order('start_at', { ascending: true });

    // Terminal visits belong in own history even before their scheduled end.
    const past = supabase
        .from('bookings')
        .select(`
      id, status, source, start_at, end_at, promotion_applied, subscription_applied,
      service_id, staff_id, branch_id, biz_id,
      booking_services (duration_min, service_id, order_index, service:services (id, name_ru, name_ky, name_en, duration_min)),
      services:services!bookings_service_id_fkey ( id, name_ru, name_ky, name_en, duration_min ),
      staff:staff!bookings_staff_id_fkey ( id, full_name ),
      branches:branches!bookings_branch_id_fkey ( id, name, lat, lon, address ),
      businesses:businesses!bookings_biz_id_fkey ( id, name, slug, tz ),
      reviews:reviews ( id, rating, comment )
    `)
        .eq('client_id', userId)
        .or(`end_at.lt.${nowISO},status.in.(paid,cancelled,no_show)`)
        .order('start_at', { ascending: false });
    return Promise.all([upcoming, past]);
}

export default async function BookingsPage() {
    const supabase = await createSupabaseServerClient();

    const { data: auth, ahead: readAhead } = await getUserAndReadAhead(supabase, (id) => readOwnBookings(supabase, id));
    const userId = auth.user?.id;
    if (!userId) {
        return <BookingsPageClient visit={await loadGuestVisit()} now={new Date().toISOString()} />;
    }
    const [{ data: upcoming, error: upcomingError }, { data: past, error: pastError }] = readAhead ?? await readOwnBookings(supabase, userId);

    // FE-08: "no upcoming bookings" after a failed read would invite a duplicate booking.
    if (upcomingError || pastError) {
        logError('CabinetBookingsPage', 'Failed to load own bookings', { upcomingError, pastError });
        return <LoadFailedNotice page />;
    }

    // A place in the live queue is shown by its own card: the time of its visit is an estimate that moves with the queue.
    const inQueue = (row: { source: string | null; status: string }) => row.source === 'walk_in' && (row.status === 'hold' || row.status === 'confirmed');
    const ahead = (upcoming ?? []).filter((row) => !inQueue(row));
    const queued = ahead.length < (upcoming ?? []).length;

    // «Записаться снова» (docs/REBOOK.md): completed visits are checked against the public catalog.
    // A failed check leaves the cards with the unchecked preset (the booking form re-checks it) and
    // hides the block; the history itself is still shown.
    const paidVisits = toRebookVisits((past ?? []).filter((row) => row.status === 'paid') as unknown as RebookVisitRow[]);
    let rebook: Record<string, { action: RebookCandidate['action']; href: string } | null> | undefined;
    let rebookCandidates: RebookCandidate[] = [];
    if (paidVisits.length > 0) {
        const resolved = await resolveRebookPresets(createSupabaseAnonClient(), paidVisits);
        if (resolved.ok) {
            rebook = Object.fromEntries([...resolved.presets].map(([id, preset]) => [id, preset ? { action: preset.action, href: preset.webPath } : null]));
            rebookCandidates = pickRebookCandidates(paidVisits, resolved.presets);
        } else {
            logError('CabinetBookingsPage', 'Failed to check rebook presets', resolved.error);
        }
    }

    // jsonb columns (promotion_applied, subscription_applied) are written by booking commands.
    return (
        <ClientCabinet
            userId={userId}
            upcoming={ahead as unknown as ComponentProps<typeof ClientCabinet>['upcoming']}
            past={(past ?? []).filter((row) => !inQueue(row)) as unknown as ComponentProps<typeof ClientCabinet>['past']}
            queued={queued}
            rebook={rebook}
            rebookCandidates={rebookCandidates}
        />
    );
}

