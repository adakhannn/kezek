/**
 * Оптимизированный хук для загрузки данных финансов с использованием React Query
 * Заменяет useShiftData с улучшенным кэшированием и производительностью
 */

import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useMemo, useRef } from 'react';

import { useSelectedStaffId } from '../../staffSelectionContext';
import type { Booking, ServiceName, Shift, ShiftItem, Stats } from '../types';
import { financeDateLabel } from '../utils/calendar';
import { fetchWithRetry } from '../utils/networkRetry';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useToast } from '@/hooks/useToast';
import type { FinanceCalendar } from '@/lib/finance/calendar';
import { staffSelectionHeaders } from '@/lib/staffSelection';

export interface FinanceData {
    calendar?: FinanceCalendar;
    todayStatus: 'open' | 'closed' | 'none';
    todayExists: boolean;
    shift: Shift | null;
    items: ShiftItem[];
    bookings: Booking[];
    services: ServiceName[];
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
    staffPercentMaster: number;
    staffPercentSalon: number;
    percentConfigured: boolean;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    branchClosed?: boolean;
    stats?: Stats;
}

export interface FinanceDataResponse {
    calendar?: FinanceCalendar;
    /** Присутствует только в ответе API; при initialData (SSR) может отсутствовать */
    ok?: true;
    today: {
        exists: boolean;
        status: 'open' | 'closed' | 'none';
        shift: Shift | null;
        items: ShiftItem[];
    };
    bookings: Booking[];
    services: ServiceName[];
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
    staffPercentMaster: number;
    staffPercentSalon: number;
    percentConfigured?: boolean;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    branchClosed?: boolean;
    stats?: Stats;
}

interface UseFinanceDataOptions {
    staffId?: string;
    date: Date | string | null;
    enabled?: boolean;
    /** Данные с сервера (SSR prefetch) — используются только для текущей даты, без отдельного запроса */
    initialData?: FinanceDataResponse | import('../services/shiftDataService').FinanceResponsePayload;
}

interface UseFinanceDataReturn {
    data: FinanceData | null;
    isLoading: boolean;
    isError: boolean;
    error: Error | null;
    refetch: () => Promise<void>;
    invalidate: () => void;
}

/**
 * Функция загрузки данных с сервера
 */
type Translate = (key: string, fallback: string) => string;
/** Without the UI translator the Russian fallback stays (FE-10). */
const keepRussian: Translate = (_key, fallback) => fallback;

export async function fetchFinanceData(
    staffId: string | undefined,
    date: Date | string | null,
    signal?: AbortSignal,
    headers: Record<string, string> = {},
    t: Translate = keepRussian,
): Promise<FinanceDataResponse> {
    const dateStr = financeDateLabel(date);
    const params = new URLSearchParams();
    if (staffId) params.set('staffId', staffId);
    if (dateStr) params.set('date', dateStr);
    const query = params.toString();
    const apiUrl = '/api/staff/finance' + (query ? '?' + query : '');

    // Ограничение ожидания: на проде загрузка смены занимает до 4 с на сервере, а на слабом интернете
    // мастера ещё дольше, поэтому 8 с обрывали запрос, который успел бы ответить (B-024).
    const timeoutMs = 15_000;
    const controller = new AbortController();

    // Пробрасываем внешний signal (от React Query) в наш AbortController
    if (signal) {
        if (signal.aborted) {
            controller.abort();
        } else {
            signal.addEventListener('abort', () => controller.abort(), { once: true });
        }
    }

    const timeoutId = setTimeout(() => {
        controller.abort();
    }, timeoutMs);

    let res: Response;
    try {
        res = await fetchWithRetry(
            apiUrl,
            {
                cache: 'no-store',
                signal: controller.signal,
                headers,
            },
            {
                // Для основного запроса финансов полностью отключаем повторы:
                // если запрос не проходит, лучше быстро показать ошибку,
                // чем ждать несколько циклов ретраев.
                retries: 0,
                baseDelayMs: 500,
                maxDelayMs: 2000,
                scope: 'FinanceData',
            }
        );
    } catch (e) {
        // Преобразуем AbortError в более понятное сообщение о таймауте
        if (e instanceof Error && e.name === 'AbortError') {
            throw new Error(t('staff.finance.load.timeout', 'Превышено время ожидания ответа сервера по финансам. Попробуйте обновить страницу или повторить попытку позже.'));
        }
        throw e;
    } finally {
        clearTimeout(timeoutId);
    }

    if (!res.ok) {
        let errorMessage = t('staff.finance.load.failed', 'Не удалось загрузить данные смены');
        try {
            const errorJson = await res.json();
            errorMessage = errorJson?.error || errorJson?.message || errorMessage;
        } catch {
            // Используем стандартное сообщение
        }
        throw new Error(errorMessage);
    }

    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || t('staff.finance.load.failed', 'Не удалось загрузить данные смены'));
    }

    // API возвращает { ok: true, data: { today, bookings, ... } }; храним в кэше только payload
    const payload = (json as { data?: FinanceDataResponse }).data;
    if (!payload) {
        throw new Error(t('staff.finance.load.badResponse', 'Неверный формат ответа: отсутствует data'));
    }
    return payload as FinanceDataResponse;
}

/**
 * Оптимизированный хук для загрузки данных финансов
 * Использует адаптивные настройки кэширования в зависимости от даты
 */
export function useFinanceData({
    staffId,
    date,
    enabled = true,
    initialData: initialDataProp,
}: UseFinanceDataOptions): UseFinanceDataReturn {
    const { t } = useLanguage();
    const toast = useToast();
    // A stable callback: the toast object itself is new on every render.
    const showError = toast.showError;
    const queryClient = useQueryClient();

    const dateStr = financeDateLabel(date);
    const queryKey = ['finance', staffId || 'current', dateStr ?? 'today'];
    // Own shift: reads name the card on screen like the writes do (ARCH-02).
    const selectedStaffId = useSelectedStaffId();

    // Определяем, является ли дата сегодняшней
    const isToday = !dateStr;

    // Адаптивные настройки кэширования:
    // - Для сегодняшней смены: данные могут обновляться чаще (5 секунд)
    // - Для прошлых дат: данные редко меняются (30 секунд)
    // - Для статистики (allShifts): данные меняются редко (5 минут)
    const staleTime = isToday 
        ? 5 * 1000  // 5 секунд для текущей смены
        : 30 * 1000; // 30 секунд для прошлых дат
    
    // Увеличиваем gcTime для прошлых дат, чтобы они хранились дольше в кэше
    // Это позволяет мгновенно переключаться между недавно просмотренными датами
    const gcTime = isToday
        ? 5 * 60 * 1000  // 5 минут для текущей смены
        : 60 * 60 * 1000; // 60 минут для прошлых дат - храним в кэше час для быстрой навигации

    const query = useQuery({
        queryKey,
        queryFn: ({ signal }) => fetchFinanceData(staffId, date, signal, staffSelectionHeaders(staffId ? null : selectedStaffId), t as Translate),
        enabled,
        initialData: isToday && initialDataProp ? initialDataProp : undefined,
        staleTime,
        gcTime,
        refetchOnWindowFocus: false, // Не рефетчить при фокусе (полагаемся на invalidateQueries)
        refetchOnReconnect: isToday, // Рефетчить при переподключении только для текущей смены
        refetchOnMount: isToday, // «Готово» на главной само добавляет строку в смену: сегодняшняя читается заново, если старше 5 секунд
        // Отключаем встроенные retry React Query, так как у нас уже есть
        // собственная логика повторов в fetchWithRetry. Это предотвращает
        // удвоение количества попыток и длинные «подвисания» запросов.
        retry: false,
    });

    // Преобразуем данные в удобный формат (защита от отсутствия response.today — например, при «Бизнес не найден»)
    const data = useMemo<FinanceData | null>(() => {
        if (!query.data) return null;

        const response = query.data as FinanceDataResponse;
        const today = response.today;
        if (!today) {
            return null;
        }
        return {
            calendar: response.calendar,
            todayStatus: today.status,
            todayExists: today.exists,
            shift: today.shift ?? null,
            items: today.items ?? [],
            bookings: response.bookings ?? [],
            services: response.services ?? [],
            allShifts: response.allShifts ?? [],
            staffPercentMaster: response.staffPercentMaster ?? DEFAULT_PERCENT_MASTER,
            staffPercentSalon: response.staffPercentSalon ?? DEFAULT_PERCENT_SALON,
            percentConfigured: response.percentConfigured ?? true,
            hourlyRate: response.hourlyRate ?? null,
            currentHoursWorked: response.currentHoursWorked ?? null,
            currentGuaranteedAmount: response.currentGuaranteedAmount ?? null,
            isDayOff: response.isDayOff ?? false,
            branchClosed: response.branchClosed ?? false,
            stats: response.stats,
        };
    }, [query.data]);

    // Обработка ошибок (через useEffect, чтобы избежать бесконечных перерисовок)
    // Храним последнее показанное сообщение, чтобы не спамить тостами при одном и том же query.error
    const lastErrorMessageRef = useRef<string | null>(null);

    React.useEffect(() => {
        if (query.isError && query.error) {
            const error = query.error instanceof Error ? query.error : new Error(String(query.error));
            const message = error.message;

            // Показываем ошибку только если это не ошибка авторизации (она обрабатывается на уровне layout)
            // и если мы ещё не показывали тост с таким текстом
            if (
                !message.toLowerCase().includes('unauthorized') &&
                lastErrorMessageRef.current !== message
            ) {
                lastErrorMessageRef.current = message;
                showError(message);
            }
        } else if (!query.isError) {
            // Сбрасываем, когда ошибки больше нет (например, после успешного refetch)
            lastErrorMessageRef.current = null;
        }
    }, [query.isError, query.error, showError]);

    return {
        data,
        isLoading: query.isLoading,
        isError: query.isError,
        error: query.error instanceof Error ? query.error : query.error ? new Error(String(query.error)) : null,
        refetch: async () => {
            await query.refetch();
        },
        invalidate: () => {
            queryClient.invalidateQueries({ queryKey });
        },
    };
}

