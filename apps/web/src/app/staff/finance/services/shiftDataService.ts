/**
 * Сервисный слой для получения данных смены сотрудника
 * Унифицированная логика для использования в разных API endpoints
 */

import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { isShiftPaymentMethod, type ShiftPaymentMethod } from '@core-domain/finance/items';
import { fromMoneyCents, sumMoney, toMoneyCents } from '@core-domain/finance/money';
import type { SupabaseClient } from '@supabase/supabase-js';

import { readFinanceCalendar, type FinanceCalendar } from '@/lib/finance/calendar';
import { readDiscountSources, withDiscountSource, type BenefitKind, type DiscountSource } from '@/lib/finance/discountSource';
import { openShiftHourlyRate } from '@/lib/finance/openShiftPreview';
import { financeReportWorkedHours } from '@/lib/finance/reportSnapshot';
import { readStaffHistory } from '@/lib/finance/staffHistory';
import { logError, logDebug } from '@/lib/log';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { readScheduledDay } from '@/lib/scheduling/read';
import { readStaffPrivateFields } from '@/lib/staffPrivateFields';

type BookingServiceRow = {
    id?: string | null; name_ru: string; name_ky?: string | null; name_en?: string | null;
    price_from?: number | null; price_to?: number | null;
};

/**
 * The catalog price of a booking, the same rule as private.booking_catalog_amount
 * (20261125140000): every service line counts, the midpoint of price_from..price_to rounded to tyiyn
 * when both are set, else whichever is set, else 0.
 */
export function bookingCatalogAmount(lines: BookingServiceRow[]): number {
    return sumMoney(lines.map((line) => {
        const from = line.price_from == null ? null : Number(line.price_from);
        const to = line.price_to == null ? null : Number(line.price_to);
        if (from != null && to != null) return fromMoneyCents(Math.round((toMoneyCents(from) + toMoneyCents(to)) / 2));
        return from ?? to ?? 0;
    }));
}

export interface ShiftDataServiceOptions {
    supabase: SupabaseClient;
    staffId: string;
    bizId: string;
    targetDate?: Date | string;
    useServiceClient?: boolean; // Для обхода RLS при просмотре владельцем
}

export interface ShiftDataServiceResult {
    ok: true;
    calendar: FinanceCalendar;
    today: {
        exists: boolean;
        status: 'open' | 'closed' | 'none';
        shift: {
            id: string;
            ledger_revision: number;
            shift_date: string;
            opened_at: string | null;
            closed_at: string | null;
            expected_start: string | null;
            late_minutes: number;
            status: 'open' | 'closed';
            total_amount: number;
            consumables_amount: number;
            master_share: number;
            salon_share: number;
            percent_master: number;
            percent_salon: number;
            hours_worked?: number | null;
            hourly_rate?: number | null;
            guaranteed_amount?: number;
            topup_amount?: number;
            discount_amount?: number | null;
            tips_amount?: number | null;
            auto_closed?: boolean | null;
        } | null;
        items: Array<{
            id: string;
            client_name: string;
            service_name: string;
            service_amount: number;
            consumables_amount: number;
            note: string | null;
            booking_id: string | null;
            created_at: string;
            discount_amount?: number | null;
            tip_amount?: number | null;
            payment_method?: string | null;
            discount_source?: DiscountSource;
            benefit_kind?: BenefitKind;
            benefit_name?: string | null;
            benefit_name_ky?: string | null;
            benefit_name_en?: string | null;
            package_amount?: number;
        }>;
    };
    bookings: Array<{
        id: string;
        client_name: string | null;
        client_phone: string | null;
        start_at: string;
        /** The booking's catalog price, all its services (the private.booking_catalog_amount rule). */
        catalog_amount: number;
        services: {
            name_ru: string;
            name_ky: string | null;
            name_en: string | null;
            service_id: string | null;
            price_from: number | null;
            price_to: number | null;
        } | null;
    }>;
    services: Array<{ name_ru: string; name_ky: string | null; name_en: string | null }>;
    staffPercentMaster: number;
    staffPercentSalon: number;
    /** False when the staff card has no percent: the page says so instead of a silent 60/40. */
    percentConfigured: boolean;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    /** The day is free because the branch is closed for it. */
    branchClosed: boolean;
    allShifts: Array<{
        shift_date: string;
        status: string;
        total_amount: number;
        master_share: number;
        salon_share: number;
        late_minutes: number;
        guaranteed_amount?: number;
        topup_amount?: number;
    }>;
    stats?: {
        totalAmount: number;
        totalMaster: number;
        totalSalon: number;
        totalLateMinutes: number;
        shiftsCount: number;
    };
}

/**
 * Получает данные смены для указанной даты
 */
export async function getShiftData({
    supabase,
    staffId,
    bizId,
    targetDate,
    useServiceClient = false
}: ShiftDataServiceOptions): Promise<ShiftDataServiceResult> {
    // Если нужен service client для обхода RLS, получаем его
    let client = supabase;
    if (useServiceClient) {
        try {
            const { getServiceClient } = await import('@/lib/supabaseService');
            client = getServiceClient();
        } catch (e) {
            // В деве/локально сервисный ключ может быть не задан.
            // В этом случае падает getServiceClient со ссылкой на SUPABASE_SERVICE_ROLE_KEY.
            // Чтобы страница не ломалась, логируем как debug и продолжаем с обычным клиентом (c RLS).
            logDebug('ShiftDataService', 'Failed to create service client, falling back to provided supabase client', e);
            client = supabase;
        }
    }
    
    const calendar = await readFinanceCalendar(client, bizId, staffId, targetDate);
    const { date: ymd, todayDate: today, dayStart: dateStart, dayEnd: dateEnd } = calendar;
    // Read next to the shift, not before it. With the explicit schedule the three legacy day-off reads below are not needed.
    const explicitSchedule = explicitSchedulingEnabled();
    const scheduledDayRead = explicitSchedule ? readScheduledDay(staffId, bizId, ymd) : Promise.resolve(null);
    const dow = new Date(ymd + 'T12:00:00Z').getUTCDay();

    // Вспомогательная обёртка для замера времени выполнения отдельных частей
    // Supabase возвращает PostgrestBuilder (thenable), поэтому принимаем PromiseLike<T>
    const measurePart = async <T>(part: string, fn: () => PromiseLike<T>): Promise<T> => {
        const t0 = Date.now();
        try {
            return await Promise.resolve(fn());
        } finally {
            const durationMs = Date.now() - t0;
            logDebug('ShiftDataService', 'Query timing', {
                part,
                durationMs,
                staffId,
                ymd,
            });
        }
    };

    // Выполняем все независимые запросы параллельно для ускорения загрузки
    const basePromises = [
        // 1. Настройки сотрудника (проценты и ставка)
        measurePart('staff', () =>
            readStaffPrivateFields(client, staffId),
        ),

        // 2. Смена за выбранную дату с позициями (объединенный запрос для уменьшения количества запросов)
        measurePart('shift_with_items', () => client.rpc('read_staff_shift_snapshot', {
            p_biz_id: bizId, p_staff_id: staffId, p_shift_date: ymd,
        })),

        // 3. Записи (bookings) сотрудника за выбранную дату
        measurePart('bookings', () =>
            client
                .from('bookings')
                .select(
                    `
                id,
                client_name,
                client_phone,
                start_at,
                services:services!bookings_service_id_fkey (id, name_ru, name_ky, name_en, price_from, price_to),
                booking_services (
                    service:services (id, name_ru, name_ky, name_en, price_from, price_to)
                )
            `,
                )
                .eq('staff_id', staffId)
                .gte('start_at', dateStart)
                .lt('start_at', dateEnd)
                .neq('status', 'cancelled')
                .order('start_at', { ascending: true }),
        ),

        // 4. Услуги сотрудника для выпадающего списка
        measurePart('services', () =>
            client
                .from('service_staff')
                .select('services:services!inner (name_ru, name_ky, name_en)')
                .eq('staff_id', staffId)
                .eq('is_active', true)
                .eq('services.active', true),
        ),
    ];

    // Добавляем проверку выходного дня и allShifts только если это сегодня (всё в одном батче)
    const legacyDayOffPromises = ymd === today && !explicitSchedule ? [
        // 5. Проверяем staff_time_off
        measurePart('day_off_time_off', () =>
            client
                .from('staff_time_off')
                .select('id')
                .eq('biz_id', bizId)
                .eq('staff_id', staffId)
                .is('cancelled_at', null)
                .lte('date_from', ymd)
                .gte('date_to', ymd),
        ),

        // 6. Проверяем staff_schedule_rules для конкретной даты
        measurePart('day_off_date_rule', () =>
            client
                .from('staff_schedule_rules')
                .select('intervals, is_active')
                .eq('biz_id', bizId)
                .eq('staff_id', staffId)
                .eq('kind', 'date')
                .eq('date_on', ymd)
                .eq('is_active', true)
                .maybeSingle(),
        ),

        // 7. Проверяем еженедельное расписание
        measurePart('day_off_weekly_schedule', () =>
            client
                .from('working_hours')
                .select('intervals')
                .eq('biz_id', bizId)
                .eq('staff_id', staffId)
                .eq('day_of_week', dow)
                .maybeSingle(),
        ),
    ] : [];

    const [results, dayOffReads, allShiftsToday, scheduledDay] = await Promise.all([
        Promise.all(basePromises),
        Promise.all(legacyDayOffPromises),
        // 8. allShifts для сегодня — в том же батче, без второго await
        ymd === today
            ? measurePart('all_shifts_today', async () => ({ data: await readStaffHistory(client, bizId, staffId), error: null }))
            : null,
        scheduledDayRead,
    ]);

    // Обрабатываем результаты с явной типизацией
    const staffDataResult = results[0] as { data: { percent_master: number | null; percent_salon: number | null; hourly_rate: number | null } | null; error: unknown };
    const shiftResult = results[1] as { data: unknown; error: { message?: string } | null };
    const bookingsResult = results[2] as {
        data: Array<{
            id: string;
            client_name: string | null;
            client_phone: string | null;
            start_at: string;
            services: BookingServiceRow | BookingServiceRow[] | null;
            booking_services?: { service?: BookingServiceRow | null }[] | null;
        }> | null;
        error: unknown;
    };
    const servicesResult = results[3] as { data: Array<{
        services: { name_ru: string; name_ky?: string | null; name_en?: string | null } | { name_ru: string; name_ky?: string | null; name_en?: string | null }[] | null;
    }> | null; error: unknown };
    const dayOffResults = dayOffReads as Array<{ data: unknown; error: unknown }>;
    const allShiftsFromBatch = ymd === today ? (allShiftsToday as AllShiftsResult) : null;
    
    const { data: staffData, error: staffError } = staffDataResult;
    if (staffError) {
        logError('ShiftDataService', 'Error loading staff for percent', staffError);
    }

    // 60/40 is the SQL shift commands' fallback; percentConfigured tells the page it is not the card's.
    const percentConfigured = staffData?.percent_master != null && staffData?.percent_salon != null;
    const staffPercentMaster = Number(staffData?.percent_master ?? DEFAULT_PERCENT_MASTER);
    const staffPercentSalon = Number(staffData?.percent_salon ?? DEFAULT_PERCENT_SALON);
    const cardHourlyRate = staffData?.hourly_rate ? Number(staffData.hourly_rate) : null;

    const { data: shiftRaw, error: shiftError } = shiftResult;
    if (shiftError) {
        logError('ShiftDataService', 'Error loading shift', shiftError);
        throw new Error(`Failed to load shift: ${shiftError?.message || 'Unknown error'}`);
    }

    // Извлекаем items из объединенного запроса и отделяем их от данных смены
    type ShiftWithItems = {
        id: string;
        ledger_revision: number;
        shift_date: string;
        opened_at: string | null;
        closed_at: string | null;
        expected_start: string | null;
        late_minutes: number;
        status: 'open' | 'closed';
        total_amount: number;
        consumables_amount: number;
        master_share: number;
        salon_share: number;
        percent_master: number;
        percent_salon: number;
        hours_worked?: number | null;
        hourly_rate?: number | null;
        guaranteed_amount?: number;
        topup_amount?: number;
        discount_amount?: number | null;
        tips_amount?: number | null;
        auto_closed?: boolean | null;
        terms_frozen_at?: string | null;
        reopen_close_cap?: string | null;
        staff_shift_items?: Array<{
            id: string;
            client_name: string;
            service_name: string;
            service_amount: number;
            consumables_amount: number;
            note: string | null;
            booking_id: string | null;
            created_at: string;
            discount_amount?: number | null;
            tip_amount?: number | null;
            payment_method?: string | null;
        }> | null;
    };

    const shiftWithItems = shiftRaw as ShiftWithItems | null;
    if (shiftWithItems && (typeof shiftWithItems.id !== 'string' || !Number.isSafeInteger(shiftWithItems.ledger_revision) || !Array.isArray(shiftWithItems.staff_shift_items))) {
        throw new Error('Incomplete shift ledger snapshot');
    }
    const shift = shiftWithItems ? {
        id: shiftWithItems.id,
        ledger_revision: shiftWithItems.ledger_revision,
        shift_date: shiftWithItems.shift_date,
        opened_at: shiftWithItems.opened_at,
        closed_at: shiftWithItems.closed_at,
        expected_start: shiftWithItems.expected_start,
        late_minutes: shiftWithItems.late_minutes,
        status: shiftWithItems.status,
        total_amount: shiftWithItems.total_amount,
        consumables_amount: shiftWithItems.consumables_amount,
        master_share: shiftWithItems.master_share,
        salon_share: shiftWithItems.salon_share,
        percent_master: shiftWithItems.percent_master,
        percent_salon: shiftWithItems.percent_salon,
        hours_worked: shiftWithItems.hours_worked,
        hourly_rate: shiftWithItems.hourly_rate,
        guaranteed_amount: shiftWithItems.guaranteed_amount,
        topup_amount: shiftWithItems.topup_amount,
        discount_amount: Number(shiftWithItems.discount_amount ?? 0),
        tips_amount: Number(shiftWithItems.tips_amount ?? 0),
        auto_closed: shiftWithItems.auto_closed === true,
    } : null;

    // Извлекаем items из объединенного запроса
    const itemsFromJoin = shiftWithItems?.staff_shift_items ?? null;

    const { data: dateBookingsRaw, error: bookingsError } = bookingsResult;
    if (bookingsError) {
        logError('ShiftDataService', 'Error loading bookings', bookingsError);
    }

    const { data: staffServices, error: servicesError } = servicesResult;
    if (servicesError) {
        logError('ShiftDataService', 'Error loading staff services', servicesError);
    }

    // Обрабатываем проверку выходного дня
    let isDayOff = false;
    if (scheduledDay) {
        isDayOff = !scheduledDay.day.intervals.length;
    } else if (ymd === today && dayOffResults.length >= 3) {
        const [timeOffsResult, dateRuleResult, whRowResult] = dayOffResults;

        // 1. Проверяем staff_time_off
        if (timeOffsResult.data && Array.isArray(timeOffsResult.data) && timeOffsResult.data.length > 0) {
            isDayOff = true;
        } else {
            // 2. Проверяем staff_schedule_rules для конкретной даты
            const dateRule = dateRuleResult.data as { intervals: unknown; is_active: boolean } | null;
            if (dateRule && dateRule.is_active) {
                const intervals = (dateRule.intervals ?? []) as { start: string; end: string }[];
                if (!Array.isArray(intervals) || intervals.length === 0) {
                    isDayOff = true;
                }
            } else {
                // 3. Проверяем еженедельное расписание
                const whRow = whRowResult.data as { intervals: unknown } | null;
                const intervals = (whRow?.intervals ?? []) as { start: string; end: string }[];
                if (!Array.isArray(intervals) || intervals.length === 0) {
                    isDayOff = true;
                }
            }
        }
    }

    // Обрабатываем items из объединенного запроса
    // Items уже загружены вместе со сменой через JOIN, сортируем их
    let items: Array<{
        id: string;
        client_name: string;
        service_name: string;
        service_amount: number;
        consumables_amount: number;
        note: string | null;
        booking_id: string | null;
        created_at: string;
        discount_amount?: number | null;
        tip_amount?: number | null;
        payment_method?: string | null;
        /** R11: whose discount (a discount card or a promotion), on discounted lines only. */
        discount_source?: DiscountSource;
        benefit_kind?: BenefitKind;
        benefit_name?: string | null;
        benefit_name_ky?: string | null;
        benefit_name_en?: string | null;
        package_amount?: number;
    }> = [];
    
    if (itemsFromJoin && Array.isArray(itemsFromJoin)) {
        // Сортируем items по created_at и id (descending)
        items = [...itemsFromJoin].sort((a, b) => {
            const dateA = new Date(a.created_at).getTime();
            const dateB = new Date(b.created_at).getTime();
            if (dateB !== dateA) {
                return dateB - dateA; // Сначала более новые
            }
            // Если даты равны, сортируем по id
            return b.id.localeCompare(a.id);
        });
    }
    items = withDiscountSource(items, await readDiscountSources(client, bizId, items));

    // allShifts уже загружены в первом батче (allShiftsFromBatch), когда ymd === today
    type AllShiftsResult = { data: Array<{
        shift_date: string | Date;
        status: string;
        total_amount: number | null;
        master_share: number | null;
        salon_share: number | null;
        late_minutes: number | null;
        guaranteed_amount?: number | null;
        topup_amount?: number | null;
    }> | null; error: unknown };
    
    const allShiftsResult: AllShiftsResult | null = allShiftsFromBatch;

    // Преобразуем bookings:
    // - базовая услуга из bookings.service_id (services)
    // - дополнительные услуги из booking_services (complex)
    const dateBookings = (dateBookingsRaw ?? []).map(
        (booking: {
            id: string;
            client_name: string | null;
            client_phone: string | null;
            start_at: string;
            services: BookingServiceRow | BookingServiceRow[] | null;
            booking_services?: { service?: BookingServiceRow | null }[] | null;
        }) => {
            const baseServices = Array.isArray(booking.services)
                ? booking.services
                : booking.services
                ? [booking.services]
                : [];
            const extraServices =
                booking.booking_services && Array.isArray(booking.booking_services)
                    ? booking.booking_services
                          .map((bs) => bs.service)
                          .filter(
                              (s): s is BookingServiceRow =>
                                  !!s && typeof s === 'object' && typeof s.name_ru === 'string',
                          )
                    : [];

            // Убираем дубликаты по name_ru: базовая услуга может повторяться в booking_services
            const seenNames = new Set<string>();
            const allServices: BookingServiceRow[] = [];
            for (const svc of [...baseServices, ...extraServices]) {
                const key = (svc.name_ru || '').trim();
                if (key && !seenNames.has(key)) {
                    seenNames.add(key);
                    allServices.push(svc);
                }
            }

            if (allServices.length === 0) {
                return {
                    id: booking.id,
                    client_name: booking.client_name,
                    client_phone: booking.client_phone,
                    start_at: booking.start_at,
                    catalog_amount: bookingCatalogAmount((booking.booking_services?.length ?? 0) > 0 ? extraServices : baseServices),
                    services: null,
                };
            }

            // Интерфейс ожидает одну услугу или null; для комплексов берём первую
            const first = allServices[0];
            return {
                id: booking.id,
                client_name: booking.client_name,
                client_phone: booking.client_phone,
                start_at: booking.start_at,
                // A complex booking lists every service (the primary one too) in booking_services.
                catalog_amount: bookingCatalogAmount((booking.booking_services?.length ?? 0) > 0 ? extraServices : baseServices),
                services: {
                    name_ru: first.name_ru || '',
                    name_ky: first.name_ky ?? null,
                    name_en: first.name_en ?? null,
                    service_id: first.id ?? null,
                    price_from: first.price_from ?? null,
                    price_to: first.price_to ?? null,
                },
            };
        },
    );

    const availableServices = (staffServices ?? [])
        .map((ss: { services: { name_ru: string; name_ky?: string | null; name_en?: string | null } | { name_ru: string; name_ky?: string | null; name_en?: string | null }[] | null }) => {
            const svc = Array.isArray(ss.services) ? ss.services[0] : ss.services;
            return svc ? { name_ru: svc.name_ru, name_ky: svc.name_ky ?? null, name_en: svc.name_en ?? null } : null;
        })
        .filter((svc: { name_ru: string; name_ky: string | null; name_en: string | null } | null): svc is { name_ru: string; name_ky: string | null; name_en: string | null } => !!svc);

    // Расчет текущих часов работы и суммы за выход для открытой смены
    let currentHoursWorked: number | null = null;
    let currentGuaranteedAmount: number | null = null;
    // The rate and the hours the close would store: the terms frozen at open, and no hours past the earlier close of a reopened shift.
    const openShift = shiftWithItems?.status === 'open' ? shiftWithItems : null;
    const hourlyRate = openShift ? openShiftHourlyRate(openShift, cardHourlyRate) : cardHourlyRate;
    if (openShift && hourlyRate) {
        currentHoursWorked = financeReportWorkedHours({ ...openShift, day_start: calendar.dayStart, day_end: calendar.dayEnd });
        if (currentHoursWorked !== null) currentGuaranteedAmount = Math.round(currentHoursWorked * hourlyRate * 100) / 100;
    }

    // Обрабатываем allShifts и статистику (только если запрашивается сегодня)
    let allShifts: Array<{
        shift_date: string;
        status: string;
        total_amount: number;
        master_share: number;
        salon_share: number;
        late_minutes: number;
        guaranteed_amount?: number;
        topup_amount?: number;
    }> = [];
    
    let stats: {
        totalAmount: number;
        totalMaster: number;
        totalSalon: number;
        totalLateMinutes: number;
        shiftsCount: number;
    } | undefined;

    if (ymd === today && allShiftsResult) {
        const { data: allShiftsData, error: statsError } = allShiftsResult as AllShiftsResult;
        
        if (statsError) {
            logError('ShiftDataService', 'Error loading shifts stats', statsError);
            throw new Error('Failed to load complete staff finance history');
        } else {
            allShifts = ((allShiftsData as Array<{
                shift_date: string | Date;
                status: string;
                total_amount: number | null;
                master_share: number | null;
                salon_share: number | null;
                late_minutes: number | null;
                guaranteed_amount?: number | null;
                topup_amount?: number | null;
            }>) ?? []).map((s) => ({
                shift_date: String(s.shift_date || '').split('T')[0].split(' ')[0], // Нормализуем дату в формат YYYY-MM-DD
                status: s.status,
                total_amount: Number(s.total_amount ?? 0),
                master_share: Number(s.master_share ?? 0),
                salon_share: Number(s.salon_share ?? 0),
                late_minutes: Number(s.late_minutes ?? 0),
                guaranteed_amount: Number(s.guaranteed_amount ?? 0),
                topup_amount: Number(s.topup_amount ?? 0),
            }));

            const closed = allShifts.filter((s) => s.status === 'closed');
            const totalAmount = closed.reduce((sum, s) => sum + s.total_amount, 0);
            const totalMaster = closed.reduce((sum, s) => sum + s.master_share, 0);
            const totalSalon = closed.reduce((sum, s) => {
                // salon_share is the final closed snapshot, already net of top-up.
                return sum + s.salon_share;
            }, 0);
            const totalLateMinutes = closed.reduce((sum, s) => sum + s.late_minutes, 0);

            stats = {
                totalAmount,
                totalMaster,
                totalSalon,
                totalLateMinutes,
                shiftsCount: closed.length,
            };
        }
    }

    return {
        ok: true,
        calendar,
        today: shift
            ? {
                  exists: true,
                  status: shift.status as 'open' | 'closed',
                  shift,
                  items,
              }
            : {
                  exists: false,
                  status: 'none' as const,
                  shift: null,
                  items: [],
              },
        bookings: dateBookings ?? [],
        services: availableServices,
        staffPercentMaster,
        staffPercentSalon,
        percentConfigured,
        hourlyRate,
        currentHoursWorked,
        currentGuaranteedAmount,
        isDayOff,
        branchClosed: scheduledDay?.day.branch_closed === true,
        allShifts,
        stats,
    };
}

/** Элемент смены в формате API (camelCase) */
export type FinanceResponsePayloadItem = {
    id: string;
    clientName: string;
    serviceName: string;
    serviceAmount: number;
    consumablesAmount: number;
    /** Promotion/package benefit of the booking (read-only, set by the save). */
    discountAmount: number;
    /** R11: 'package' — a discount card, 'promotion' — a promotion; absent when there is no discount. */
    discountSource?: DiscountSource;
    /** Visit packages fix pack: the booking's benefit for the line label; absent without one. */
    benefitKind?: BenefitKind;
    benefitName?: string | null;
    benefitNameKy?: string | null;
    benefitNameEn?: string | null;
    /** The prepaid part of serviceAmount (paid from a package); 0 otherwise. Only serviceAmount - packageAmount is money. */
    packageAmount: number;
    /** Tip: 100% to the master, outside the turnover. */
    tipAmount: number;
    paymentMethod: ShiftPaymentMethod;
    bookingId: string | null;
    createdAt: string | null;
};

/** Формат ответа для API и SSR: today.items в camelCase, остальное без изменений */
export type FinanceResponsePayload = {
    calendar: FinanceCalendar;
    today: Omit<ShiftDataServiceResult['today'], 'items'> & {
        items: FinanceResponsePayloadItem[];
    };
    bookings: ShiftDataServiceResult['bookings'];
    services: ShiftDataServiceResult['services'];
    allShifts: ShiftDataServiceResult['allShifts'];
    staffPercentMaster: number;
    staffPercentSalon: number;
    /** False when the staff card has no percent: the page says so instead of a silent 60/40. */
    percentConfigured: boolean;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    branchClosed: boolean;
    stats: ShiftDataServiceResult['stats'];
};

/**
 * Строит payload для API / SSR из результата getShiftData (items в camelCase).
 * Используется в API route и при серверном prefetch для страницы финансов.
 */
export function buildFinanceResponsePayload(result: ShiftDataServiceResult): FinanceResponsePayload {
    const items: FinanceResponsePayloadItem[] = (result.today.items || []).map((item) => ({
        id: item.id,
        clientName: item.client_name || '',
        serviceName: item.service_name || '',
        serviceAmount: item.service_amount || 0,
        consumablesAmount: item.consumables_amount || 0,
        discountAmount: Number(item.discount_amount ?? 0),
        ...(item.discount_source ? { discountSource: item.discount_source } : {}),
        ...(item.benefit_kind
            ? { benefitKind: item.benefit_kind, benefitName: item.benefit_name ?? null, benefitNameKy: item.benefit_name_ky ?? null, benefitNameEn: item.benefit_name_en ?? null }
            : {}),
        packageAmount: Number(item.package_amount ?? 0),
        tipAmount: Number(item.tip_amount ?? 0),
        paymentMethod: isShiftPaymentMethod(item.payment_method) ? item.payment_method : 'cash',
        bookingId: item.booking_id || null,
        createdAt: item.created_at ?? null,
    }));
    return {
        calendar: result.calendar,
        today: { ...result.today, items },
        bookings: result.bookings,
        services: result.services,
        allShifts: result.allShifts,
        staffPercentMaster: result.staffPercentMaster,
        staffPercentSalon: result.staffPercentSalon,
        percentConfigured: result.percentConfigured,
        hourlyRate: result.hourlyRate,
        currentHoursWorked: result.currentHoursWorked,
        currentGuaranteedAmount: result.currentGuaranteedAmount,
        isDayOff: result.isDayOff,
        branchClosed: result.branchClosed,
        stats: result.stats,
    };
}

