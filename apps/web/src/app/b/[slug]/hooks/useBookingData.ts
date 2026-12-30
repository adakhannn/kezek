import { businessLocalDate, isClientVisiblePromotion, isPromotionValidOnDay } from '@shared-client/promotions';
import { useQuery } from '@tanstack/react-query';

import { linksOfStaff } from '../bookingSelection';

import { supabase } from '@/lib/supabaseClient';
import { dayBoundsInTz, getBusinessTimezone } from '@/lib/time';

type Branch = {
    id: string;
    name: string;
    address?: string | null;
    review_avg: number | null;
    review_count: number;
};

type Service = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    branch_id: string;
};

type Staff = {
    id: string;
    full_name: string;
    branch_id: string;
    avatar_url?: string | null;
    review_avg: number | null;
    review_count: number;
};

type Promotion = {
    id: string;
    branch_id: string;
    promotion_type: string;
    title_ru: string | null;
    title_ky?: string | null;
    title_en?: string | null;
    params: Record<string, unknown>;
    valid_from?: string | null;
    valid_to?: string | null;
    branches?: { name: string };
};

type BookingData = {
    branches: Branch[];
    services: Service[];
    staff: Staff[];
    promotions: Promotion[];
};

/**
 * Хук для загрузки данных бизнеса с кэшированием
 * Использует React Query для автоматического кэширования и управления состоянием
 */
export function useBookingData(bizId: string, timeZone: string | null | undefined) {
    return useQuery<BookingData>({
        queryKey: ['booking-data', bizId, timeZone ?? null],
        queryFn: async () => {
            // Загружаем филиалы
            const { data: branches, error: branchesError } = await supabase
                .from('branches')
                .select('id, name, address, review_avg, review_count')
                .eq('biz_id', bizId)
                .eq('is_active', true)
                .order('review_avg', { ascending: false, nullsFirst: false })
                .order('name');

            if (branchesError) throw branchesError;
            if (!branches || branches.length === 0) {
                return { branches: [], services: [], staff: [], promotions: [] };
            }

            const branchIds = branches.map((b) => b.id);

            // Загружаем услуги, мастеров и промо параллельно
            const [servicesResult, staffResult, promotionsResult] = await Promise.all([
                supabase
                    .from('services')
                    .select('id, name_ru, name_ky, name_en, duration_min, price_from, price_to, branch_id')
                    .eq('biz_id', bizId)
                    .eq('active', true)
                    .order('name_ru'),
                supabase
                    .from('staff')
                    .select('id, full_name, branch_id, avatar_url, review_avg, review_count')
                    .eq('biz_id', bizId)
                    .eq('is_active', true)
                    .order('review_avg', { ascending: false, nullsFirst: false })
                    .order('full_name'),
                branchIds.length > 0
                    ? supabase
                          .from('branch_promotions')
                          .select('id, branch_id, promotion_type, title_ru, title_ky, title_en, params, valid_from, valid_to, branches(name)')
                          .in('branch_id', branchIds)
                          .eq('is_active', true)
                          .order('created_at', { ascending: false })
                    : Promise.resolve({ data: [], error: null }),
            ]);

            if (servicesResult.error) throw servicesResult.error;
            if (staffResult.error) throw staffResult.error;
            if (promotionsResult.error) throw promotionsResult.error;

            return {
                branches: branches || [],
                services: servicesResult.data || [],
                staff: staffResult.data || [],
                // N7: the validity window is the business-local day (businesses.tz), as in useBranchPromotions.
                promotions: clientVisiblePromotions((promotionsResult.data || []) as Promotion[], timeZone),
            };
        },
        staleTime: 5 * 60 * 1000, // 5 минут
        gcTime: 10 * 60 * 1000, // 10 минут
    });
}

/**
 * Promotions a client can get (R1, R6, R12): supported types with valid params, in their window on the
 * business-local day. Owners and managers read their own rows through RLS too, so the filter is applied here as well.
 */
export function clientVisiblePromotions(promotions: Promotion[], timeZone: string | null | undefined): Promotion[] {
    const today = businessLocalDate(timeZone);
    return promotions.filter((promotion) => isClientVisiblePromotion(promotion) && isPromotionValidOnDay(promotion, today));
}

/**
 * Хук для загрузки промоакций филиала с кэшированием
 */
export function useBranchPromotions(branchId: string | null, timeZone?: string | null) {
    return useQuery<Promotion[]>({
        queryKey: ['branch-promotions', branchId, timeZone ?? null],
        queryFn: async () => {
            if (!branchId) return [];

            const { data, error } = await supabase
                .from('branch_promotions')
                .select('id, branch_id, promotion_type, title_ru, title_ky, title_en, params, valid_from, valid_to')
                .eq('branch_id', branchId)
                .eq('is_active', true)
                .order('created_at', { ascending: false });

            if (error) throw error;
            return clientVisiblePromotions((data || []) as Promotion[], timeZone);
        },
        enabled: !!branchId,
        staleTime: 2 * 60 * 1000, // 2 минуты (промо меняются реже)
        gcTime: 5 * 60 * 1000,
    });
}

/**
 * Who does what. The page brings it with the masters (service_ids), so nothing is asked on opening and the first paint is
 * right; the browser asks again when it gets old.
 */
export function useServiceStaff(bizId: string, staff: readonly { id: string; service_ids?: readonly string[] }[]) {
    const staffIds = staff.map((person) => person.id).sort();
    const known = linksOfStaff(staff);
    return useQuery<Array<{ service_id: string; staff_id: string; is_active: boolean }>>({
        // With the links themselves: a page that brings others (a refresh, the present answer after the one of last time) is not held back by the first.
        queryKey: ['service-staff', bizId, staffIds.join(','), known?.map((link) => `${link.staff_id}:${link.service_id}`).sort().join(',') ?? null],
        initialData: known,
        queryFn: async () => {
            if (staffIds.length === 0) return [];

            const { data, error } = await supabase
                .from('service_staff')
                .select('service_id, staff_id, is_active')
                .eq('is_active', true)
                .in('staff_id', staffIds);

            if (error) throw error;
            return (data || []) as Array<{ service_id: string; staff_id: string; is_active: boolean }>;
        },
        enabled: staffIds.length > 0,
        staleTime: 5 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
    });
}

/**
 * Хук для загрузки бронирований клиента на выбранный день
 */
export function useClientBookings(bizId: string, dayStr: string | null, enabled: boolean, timezone?: string | null) {
    const tz = getBusinessTimezone(timezone);
    return useQuery<number>({
        queryKey: ['client-bookings', bizId, dayStr, tz],
        queryFn: async () => {
            if (!dayStr) return 0;

            const { data: auth } = await supabase.auth.getUser();
            const userId = auth.user?.id;
            if (!userId) return 0;

            // Брони клиента в этом бизнесе в выбранный день по времени бизнеса. Окно ±12 ч
            // вокруг суток UTC (48 часов) ловило записи соседних дней (FE-13).
            const { start: dayStart, end: dayEnd } = dayBoundsInTz(dayStr, tz);

            const { data, error } = await supabase
                .from('bookings')
                .select('id', { count: 'exact' })
                .eq('biz_id', bizId)
                .eq('client_id', userId)
                .in('status', ['hold', 'confirmed', 'paid'])
                .gte('start_at', dayStart.toISOString())
                .lt('start_at', dayEnd.toISOString());

            if (error) throw error;
            return (data?.length || 0);
        },
        enabled: enabled && !!dayStr,
        staleTime: 1 * 60 * 1000, // 1 минута (брони могут быстро меняться)
        gcTime: 2 * 60 * 1000,
    });
}

