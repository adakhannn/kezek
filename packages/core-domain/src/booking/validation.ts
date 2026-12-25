/**
 * Валидация данных для бронирований и промоакций
 */

import { normalizeClientNote } from './clientNote';
import type { BookingServiceItem, CreateBookingParams, CreateGuestBookingParams, PromotionType, PromotionParams } from './types';

/** Минимальный тип филиала для проверки при бронировании */
export type BranchForBookingCheck = { id: string; is_active?: boolean } | null;

/**
 * Проверяет, подходит ли филиал для создания/привязки бронирования.
 * Используется для упрощения ветвлений в use-case и API (после получения филиала из репозитория или ответа).
 */
export function validateBranchForBooking(branch: BranchForBookingCheck): boolean {
    if (branch == null || typeof branch !== 'object') return false;
    if (typeof branch.id !== 'string' || branch.id.trim() === '') return false;
    if (branch.is_active !== undefined && branch.is_active !== true) return false;
    return true;
}

/**
 * Валидирует параметры создания бронирования (biz_id, service_id, staff_id, start_at; branch_id опционален).
 *
 * @param params - Входные данные (обычно тело запроса)
 * @returns { valid: true, data } при успехе или { valid: false, error } при ошибке
 */
export function validateCreateBookingParams(params: unknown): {
    valid: boolean;
    error?: string;
    data?: CreateBookingParams;
} {
    if (!params || typeof params !== 'object') {
        return { valid: false, error: 'Параметры должны быть объектом' };
    }

    const p = params as Record<string, unknown>;

    // Проверка обязательных полей
    if (typeof p.biz_id !== 'string' || !p.biz_id.trim()) {
        return { valid: false, error: 'biz_id обязателен и должен быть строкой' };
    }

    if (typeof p.service_id !== 'string' || !p.service_id.trim()) {
        return { valid: false, error: 'service_id обязателен и должен быть строкой' };
    }

    if (typeof p.staff_id !== 'string' || !p.staff_id.trim()) {
        return { valid: false, error: 'staff_id обязателен и должен быть строкой' };
    }

    if (typeof p.start_at !== 'string' || !p.start_at.trim()) {
        return { valid: false, error: 'start_at обязателен и должен быть ISO-строкой' };
    }

    // Валидация ISO-даты
    const startAtDate = new Date(p.start_at);
    if (isNaN(startAtDate.getTime())) {
        return { valid: false, error: 'start_at должен быть валидной ISO-датой' };
    }

    // branch_id опционален
    const branch_id = p.branch_id !== undefined && p.branch_id !== null 
        ? (typeof p.branch_id === 'string' ? p.branch_id : null)
        : null;

    // Опциональная поддержка массива services (комплексы услуг).
    // На этом этапе не требуем обязательного наличия services, но если оно есть — проверяем базовую структуру.
    let services: BookingServiceItem[] | undefined;
    if (Array.isArray(p.services)) {
        const parsed: BookingServiceItem[] = [];
        for (const raw of p.services) {
            if (!raw || typeof raw !== 'object') {
                return { valid: false, error: 'Каждый элемент services должен быть объектом' };
            }
            const item = raw as Record<string, unknown>;
            if (typeof item.service_id !== 'string' || !item.service_id.trim()) {
                return { valid: false, error: 'service_id в каждом элементе services обязателен и должен быть строкой' };
            }
            if (typeof item.duration_min !== 'number' || !Number.isFinite(item.duration_min) || item.duration_min <= 0) {
                return { valid: false, error: 'duration_min в services должен быть положительным числом' };
            }

            const normalized: BookingServiceItem = {
                service_id: item.service_id.trim(),
                duration_min: item.duration_min,
            };

            if (item.order_index !== undefined) {
                if (typeof item.order_index !== 'number' || !Number.isInteger(item.order_index) || item.order_index < 0) {
                    return { valid: false, error: 'order_index в services должен быть целым неотрицательным числом' };
                }
                normalized.order_index = item.order_index;
            }

            if (item.price_from !== undefined) {
                if (typeof item.price_from !== 'number' || !Number.isFinite(item.price_from) || item.price_from < 0) {
                    return { valid: false, error: 'price_from в services должен быть неотрицательным числом' };
                }
                normalized.price_from = item.price_from;
            }

            if (item.price_to !== undefined) {
                if (typeof item.price_to !== 'number' || !Number.isFinite(item.price_to) || item.price_to < 0) {
                    return { valid: false, error: 'price_to в services должен быть неотрицательным числом' };
                }
                normalized.price_to = item.price_to;
            }

            parsed.push(normalized);
        }

        if (parsed.length === 0) {
            return { valid: false, error: 'Если передан массив services, он не должен быть пустым' };
        }

        services = parsed;
    }

    const client_note = typeof p.client_note === 'string' ? normalizeClientNote(p.client_note) : null;

    return {
        valid: true,
        data: {
            biz_id: p.biz_id.trim(),
            branch_id,
            service_id: p.service_id.trim(),
            staff_id: p.staff_id.trim(),
            start_at: p.start_at.trim(),
            services,
            ...(p.any_staff === true ? { any_staff: true } : {}),
            ...(typeof p.visitor_name === 'string' && p.visitor_name.trim() ? { visitor_name: p.visitor_name.trim() } : {}),
            ...(typeof p.client_phone === 'string' && p.client_phone.trim() ? { client_phone: p.client_phone.trim() } : {}),
            ...(client_note ? { client_note } : {}),
        },
    };
}

/**
 * Валидирует параметры создания гостевой брони (включая client_name, client_phone; client_email опционален).
 * Сначала проверяет базовые поля брони через validateCreateBookingParams.
 *
 * @param params - Входные данные (тело запроса)
 * @returns { valid: true, data } или { valid: false, error }
 */
export function validateCreateGuestBookingParams(params: unknown): {
    valid: boolean;
    error?: string;
    data?: CreateGuestBookingParams;
} {
    if (!params || typeof params !== 'object') {
        return { valid: false, error: 'Параметры должны быть объектом' };
    }

    const p = params as Record<string, unknown>;

    // Проверка обязательных полей (наследуем от CreateBookingParams)
    const bookingValidation = validateCreateBookingParams({
        biz_id: p.biz_id,
        branch_id: p.branch_id,
        service_id: p.service_id,
        staff_id: p.staff_id,
        any_staff: p.any_staff,
        start_at: p.start_at,
        services: Array.isArray(p.services) ? p.services : undefined,
        client_note: p.client_note,
    });

    if (!bookingValidation.valid || !bookingValidation.data) {
        return { valid: false, error: bookingValidation.error };
    }

    // Дополнительные проверки для гостевой брони
    if (typeof p.branch_id !== 'string' || !p.branch_id.trim()) {
        return { valid: false, error: 'branch_id обязателен для гостевой брони' };
    }

    if (typeof p.client_name !== 'string' || !p.client_name.trim()) {
        return { valid: false, error: 'client_name обязателен и должен быть строкой' };
    }

    if (typeof p.client_phone !== 'string' || !p.client_phone.trim()) {
        return { valid: false, error: 'client_phone обязателен и должен быть строкой' };
    }

    // Нормализация телефона (убираем пробелы, дефисы)
    const normalizedPhone = p.client_phone.replace(/\s+/g, '').replace(/[-\s()]/g, '');

    // client_email опционален
    const client_email = p.client_email !== undefined && p.client_email !== null
        ? (typeof p.client_email === 'string' ? p.client_email.trim() || null : null)
        : null;

    // Валидация email, если указан
    if (client_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client_email)) {
        return { valid: false, error: 'client_email должен быть валидным email-адресом' };
    }

    return {
        valid: true,
        data: {
            ...bookingValidation.data,
            branch_id: p.branch_id.trim(),
            client_name: p.client_name.trim(),
            client_phone: normalizedPhone,
            client_email,
        },
    };
}

/**
 * Валидирует параметры промоакции в зависимости от типа (visit_count, discount_percent и т.д.).
 *
 * @param promotionType - Тип промо (free_after_n_visits, birthday_discount, referral_free и др.)
 * @param params - Объект параметров промоакции
 * @returns { valid: true, data } или { valid: false, error }
 */
export function validatePromotionParams(
    promotionType: PromotionType,
    params: unknown
): {
    valid: boolean;
    error?: string;
    data?: PromotionParams;
} {
    if (!params || typeof params !== 'object') {
        return { valid: false, error: 'Параметры промоакции должны быть объектом' };
    }

    const p = params as Record<string, unknown>;

    switch (promotionType) {
        case 'free_after_n_visits':
            if (typeof p.visit_count !== 'number' || p.visit_count <= 0) {
                return { valid: false, error: 'visit_count должен быть положительным числом' };
            }
            return { valid: true, data: { visit_count: p.visit_count } };

        case 'birthday_discount':
        case 'first_visit_discount':
        case 'referral_discount_50':
            if (typeof p.discount_percent !== 'number' || p.discount_percent < 0 || p.discount_percent > 100) {
                return { valid: false, error: 'discount_percent должен быть числом от 0 до 100' };
            }
            return { valid: true, data: { discount_percent: p.discount_percent } };

        case 'referral_free':
            // referral_free может не требовать параметров или иметь свои
            return { valid: true, data: p as PromotionParams };

        default:
            return { valid: true, data: p as PromotionParams };
    }
}

/**
 * Извлекает идентификатор бронирования из результата RPC (confirm_booking, quick_book_guest и т.д.).
 *
 * @param rpcResult - Результат RPC: строка (id) или объект с полем booking_id или id
 * @returns UUID бронирования или null, если не найден
 */
export function extractBookingId(rpcResult: unknown): string | null {
    if (typeof rpcResult === 'string') {
        return rpcResult;
    }

    if (rpcResult && typeof rpcResult === 'object') {
        const rec = rpcResult as Record<string, unknown>;
        if (typeof rec.booking_id === 'string') {
            return rec.booking_id;
        }
        if (typeof rec.id === 'string') {
            return rec.id;
        }
    }

    return null;
}

