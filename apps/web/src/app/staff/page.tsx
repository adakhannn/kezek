// apps/web/src/app/staff/page.tsx
import { formatInTimeZone } from 'date-fns-tz';

import StaffCabinet from './StaffCabinet';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { MasterQr } from '@/components/share/MasterQr';
import { getStaffPageContext } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { readStaffPrivateFields } from '@/lib/staffPrivateFields';
import { getServiceClient } from '@/lib/supabaseService';
import { TZ } from '@/lib/time';
import { queueInUseBy } from '@/lib/walkInQueue/queueInUse';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function Page() {
    // The layout shows sign-in, the business chooser or the error; the page renders nothing then.
    const context = await getStaffPageContext();
    if (!context) return null;
    const { supabase, userId, staffId, bizId, branchId } = context;

    // Текущее время в нужной TZ как ISO (с оффсетом)
    const nowISO = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");

    // Параллельные запросы: информация о сотруднике, филиале, услугах и бронях
    const [
        staffResult,
        branchResult,
        servicesResult,
        upcomingResult,
        pastResult,
        queue
    ] = await Promise.all([
        // Информация о сотруднике
        // Свои контакты сотрудник читает через проверяющую функцию: колонки закрыты для чужих сессий.
        readStaffPrivateFields(supabase, staffId),
        // Информация о филиале
        supabase
            .from('branches')
            .select('id, name, address')
            .eq('id', branchId as string)
            .single(),
        // Услуги, которыми владеет сотрудник
        supabase
            .from('service_staff')
            .select(`
                is_active,
                service_id,
                services:services (
                    id,
                    name_ru,
                    name_ky,
                    name_en,
                    duration_min,
                    price_from,
                    price_to,
                    active
                )
            `)
            .eq('staff_id', staffId)
            .eq('is_active', true),
        // Предстоящие брони (исключаем отменённые) - записи, которые еще не закончились (end_at >= now)
        supabase
            .from('bookings')
            .select(`
                id, status, start_at, end_at, client_name, client_phone,
                services:services!bookings_service_id_fkey ( name_ru, name_ky, name_en, duration_min ),
                branches:branches!bookings_branch_id_fkey ( name, lat, lon, address ),
                businesses:businesses!bookings_biz_id_fkey ( name, slug )
            `)
            .eq('staff_id', staffId)
            .neq('status', 'cancelled')
            .gte('end_at', nowISO)
            .order('start_at', { ascending: true }),
        // Прошедшие брони - записи, которые уже закончились (end_at < now)
        supabase
            .from('bookings')
            .select(`
                id, status, start_at, end_at, client_name, client_phone,
                services:services!bookings_service_id_fkey ( name_ru, name_ky, name_en, duration_min ),
                branches:branches!bookings_branch_id_fkey ( name, lat, lon, address ),
                businesses:businesses!bookings_biz_id_fkey ( name, slug )
            `)
            .eq('staff_id', staffId)
            .lt('end_at', nowISO)
            .order('start_at', { ascending: false }),
        queueInUseBy(getServiceClient(), bizId, staffId),
    ]);

    // FE-08: a failed read is an error, not "no assigned services" or 0/0 bookings. A missing
    // branch (staff without a branch) stays a hidden card.
    const failed = [staffResult, servicesResult, upcomingResult, pastResult].find((result) => result.error);
    if (failed) {
        logError('StaffCabinetPage', 'Failed to load staff cabinet data', { staffId, error: failed.error });
        return <LoadFailedNotice page />;
    }

    const staff = staffResult.data;
    const branch = branchResult.data;
    const servicesData = servicesResult.data ?? [];
    const upcoming = upcomingResult.data ?? [];
    const past = pastResult.data ?? [];

    // Извлекаем услуги из service_staff (только активные услуги)
    type ServiceType = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number; price_from: number | null; price_to: number | null; active: boolean };
    const services: ServiceType[] = servicesData
        .filter(ss => ss.is_active && ss.services)
        .map(ss => {
            const svc = Array.isArray(ss.services) ? ss.services[0] : ss.services;
            return svc as ServiceType;
        })
        .filter(svc => svc && typeof svc === 'object' && 'id' in svc && 'name_ru' in svc && svc.active === true);

    return (
        <StaffCabinet
            userId={userId}
            staffId={staffId}
            bizId={bizId}
            queue={queue}
            staffName={staff?.full_name ?? ''}
            avatarUrl={staff?.avatar_url ?? null}
            branch={branch ? { id: branch.id, name: branch.name, address: branch.address } : null}
            services={services}
            upcoming={upcoming}
            past={past}
            qr={<MasterQr bizId={bizId} staffId={staffId} own />}
        />
    );
}

