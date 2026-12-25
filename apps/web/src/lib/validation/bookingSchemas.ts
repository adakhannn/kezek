/**
 * Zod схемы для валидации данных бронирования
 */

import { CLIENT_NOTE_MAX } from '@core-domain/booking';
import { z } from 'zod';

import { uuidSchema, nameSchema, phoneSchema, emailSchema, isoDateTimeSchema } from './schemas';

/**
 * Схема для quick-hold (быстрое бронирование для авторизованных).
 * Либо service_id (одна услуга), либо services (массив для комплекса).
 * Поле service_id остаётся обязательным для домена, но на уровне API
 * мы допускаем, что клиент может передать только services — в этом
 * случае service_id будет подставлен из первой услуги.
 */
export const quickHoldSchema = z
    .object({
        biz_id: uuidSchema,
        branch_id: uuidSchema.optional(),
        service_id: uuidSchema.optional(),
        services: z
            .array(
                z.object({
                    service_id: uuidSchema,
                    duration_min: z.number().int().positive(),
                    order_index: z.number().int().min(0).optional(),
                }),
            )
            .optional(),
        staff_id: uuidSchema,
        /** «Любой мастер» (20261231730000): staff_id is the master shown for this time, another free one may take the client. */
        any_staff: z.boolean().optional(),
        start_at: isoDateTimeSchema,
        /** Booking for someone else: the name of the person who comes (create_confirmed_booking, 20261231380000). */
        visitor_name: z.string().trim().min(1).max(60).regex(/^\p{L}[\p{L}\p{M}' \u2019-]*$/u).optional(),
        /** The client's own number when the account has none (20261231670000); kept in an empty profile. */
        client_phone: phoneSchema.optional(),
        /** What the client asks for with this visit (bookings.client_note, 20261231760000). */
        client_note: z.string().max(CLIENT_NOTE_MAX).optional(),
    })
    .refine(
        (data) =>
            (typeof data.service_id === 'string' && data.service_id.length > 0) ||
            (Array.isArray(data.services) && data.services.length > 0),
        { message: 'Either service_id or non-empty services array is required' },
    );

const bookingServiceItemSchema = z.object({
    service_id: uuidSchema,
    duration_min: z.number().int().positive(),
    order_index: z.number().int().min(0).optional(),
});

/**
 * Схема для quick-book-guest (гостевое бронирование).
 * Либо service_id (одна услуга), либо services (массив для комплекса).
 */
export const quickBookGuestSchema = z
    .object({
        biz_id: uuidSchema,
        branch_id: uuidSchema,
        service_id: uuidSchema.optional(),
        services: z.array(bookingServiceItemSchema).optional(),
        staff_id: uuidSchema,
        /** «Любой мастер», as in quickHoldSchema. */
        any_staff: z.boolean().optional(),
        start_at: isoDateTimeSchema,
        client_name: nameSchema,
        client_phone: phoneSchema,
        client_email: emailSchema.optional().nullable(),
        /** As in quickHoldSchema. */
        client_note: z.string().max(CLIENT_NOTE_MAX).optional(),
    })
    .refine(
        (data) =>
            (typeof data.service_id === 'string' && data.service_id.length > 0) ||
            (Array.isArray(data.services) && data.services.length > 0),
        { message: 'Either service_id or non-empty services array is required' }
    );

/**
 * Схема для отметки посещения
 */
export const markAttendanceSchema = z.object({
    booking_id: uuidSchema,
    attended: z.boolean(),
});


/** POST /api/bookings/[id]/reschedule: the new start of the client's own booking. */
export const bookingRescheduleSchema = z.object({
    start_at: isoDateTimeSchema,
});
