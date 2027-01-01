/**
 * Общие Zod схемы для валидации данных в API routes
 */

import { z } from 'zod';

/**
 * UUID валидация
 */
export const uuidSchema = z.string().uuid('Invalid UUID format');

/**
 * Email валидация
 */
export const emailSchema = z.string().email('Invalid email format').max(255, 'Email too long').optional().nullable();

/**
 * Телефон в формате E.164
 */
export const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in E.164 format (e.g., +996555123456)');

/**
 * Имя (2-100 символов)
 */
export const nameSchema = z.string().min(2, 'Name must be at least 2 characters').max(100, 'Name too long');

/**
 * ISO дата-время строка
 * Zod .datetime() принимает формат ISO 8601: YYYY-MM-DDTHH:mm:ss[+-]HH:mm или YYYY-MM-DDTHH:mm:ssZ
 * Поддерживает форматы с двоеточием и без в оффсете
 */
export const isoDateTimeSchema = z.string().refine(
    (val) => {
        // Проверяем различные форматы ISO 8601
        const isoPatterns = [
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, // UTC
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, // С двоеточием в оффсете
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}$/, // Без двоеточия в оффсете
        ];
        return isoPatterns.some(pattern => pattern.test(val));
    },
    { message: 'Invalid ISO datetime format' }
);

/**
 * Положительное число
 */
export const positiveNumberSchema = z.number().positive('Must be a positive number');

/**
 * Неотрицательное число
 */
export const nonNegativeNumberSchema = z.number().nonnegative('Must be a non-negative number');

/**
 * Slug (латиница, цифры, дефисы)
 */
export const slugSchema = z.string().regex(/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens').min(1).max(100);

/**
 * URL
 */
export const urlSchema = z.string().url('Invalid URL format');

/**
 * Координаты (широта, долгота)
 */
export const latSchema = z.number().min(-90, 'Latitude must be between -90 and 90').max(90, 'Latitude must be between -90 and 90');
export const lonSchema = z.number().min(-180, 'Longitude must be between -180 and 180').max(180, 'Longitude must be between -180 and 180');

/**
 * Массив UUID
 */
export const uuidArraySchema = z.array(uuidSchema).min(1, 'At least one UUID required');

/**
 * Дата в формате YYYY-MM-DD
 */
export const dateStringSchema = z.string().regex(
    /^\d{4}-\d{2}-\d{2}$/,
    'Date must be in YYYY-MM-DD format'
).refine(
    (val) => {
        const [year, month, day] = val.split('-').map(Number);
        if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
            return false;
        }
        if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
            return false;
        }
        const testDate = new Date(year, month - 1, day);
        return testDate.getFullYear() === year && 
               testDate.getMonth() === month - 1 && 
               testDate.getDate() === day;
    },
    { message: 'Invalid date (e.g., day does not exist in month)' }
);

/**
 * Схема для одного элемента смены (shift item)
 * 
 * Синхронизирована с TypeScript типом ShiftItem и валидацией на фронтенде.
 * Поля clientName и serviceName опциональны, так как:
 * - clientName может быть пустым, если есть bookingId
 * - serviceName опционально
 * - Максимальная длина 200 символов (как в валидации на фронтенде)
 */
export const shiftItemSchema = z.object({
    id: z.string().uuid().optional().nullable(),
    // Stable draft identity: retries persist the same row rather than creating a new one.
    clientId: z.string().uuid().optional(),
    clientName: z.union([
        z.string().max(200, 'Client name too long (maximum 200 characters)'),
        z.literal(''),
        z.null(),
    ]).optional(),
    serviceName: z.union([
        z.string().max(200, 'Service name too long (maximum 200 characters)'),
        z.literal(''),
        z.null(),
    ]).optional(),
    serviceAmount: z.number()
        .nonnegative('Service amount cannot be negative')
        .max(100000000, 'Service amount too large (maximum 100,000,000)')
        .default(0),
    consumablesAmount: z.number()
        .nonnegative('Consumables amount cannot be negative')
        .max(100000000, 'Consumables amount too large (maximum 100,000,000)')
        .default(0),
    bookingId: z.string().uuid().optional().nullable(),
    createdAt: z.string().optional().nullable(),
    // 20261216090000: how the client paid (a package booking row is always "package", set by the save)
    // and the tip (100% to the master, outside the turnover and the percentage).
    paymentMethod: z.enum(['cash', 'card', 'transfer', 'package']).optional(),
    tipAmount: z.number()
        .nonnegative('Tip cannot be negative')
        .max(100000000, 'Tip too large (maximum 100,000,000)')
        .optional(),
    // Read-only: the discount is derived by the save from the booking's benefit; an echoed value is ignored.
    discountAmount: z.number().nonnegative().max(1000000000000).optional().nullable(),
    // Read-only (promotions fix pack R11): whose discount it is; an echoed value is accepted and ignored.
    discountSource: z.enum(['package', 'promotion']).optional().nullable(),
    // Read-only (visit packages fix pack): the line label and the prepaid part; echoed values are ignored.
    benefitKind: z.enum(['prepaid', 'discount_card', 'promotion']).optional().nullable(),
    benefitName: z.string().max(500).optional().nullable(),
    benefitNameKy: z.string().max(500).optional().nullable(),
    benefitNameEn: z.string().max(500).optional().nullable(),
    packageAmount: z.number().nonnegative().max(1000000000000).optional().nullable(),
    // Read-only (gift certificates): set by POST /api/staff/shift/certificate; echoed values are ignored.
    certificateId: z.string().uuid().optional().nullable(),
    certificateAmount: z.number().nonnegative().max(1000000000000).optional().nullable(),
    // 20261227090200 (S6): after a package visit of this line's booking was reverted, the package to debit it from
    // again (a package of this business). Absent keeps the saved choice; null clears it. Without a choice the line
    // stays at its normal price.
    packageId: z.string().uuid().optional().nullable(),
}).strict();

/**
 * Схема для массива элементов смены
 */
export const shiftItemsArraySchema = z.array(shiftItemSchema).max(1000, 'Too many items (maximum 1000)');

/**
 * Схема для запроса сохранения элементов смены
 */
export const saveShiftItemsSchema = z.object({
    items: shiftItemsArraySchema,
    staffId: z.string().uuid().optional(),
    shiftDate: dateStringSchema.optional(),
    expectedShiftId: z.string().uuid().nullable(),
    expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
}).strict().refine(
    (data) => (data.expectedShiftId === null) === (data.expectedRevision === null),
    { message: 'Shift identity and revision must refer to the same snapshot' },
);

/**
 * Схема для запроса закрытия смены
 */
export const closeShiftSchema = z.object({
    expectedShiftId: z.string().uuid(),
    expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    items: shiftItemsArraySchema.optional(),
    totalAmount: z.number().nonnegative('Total amount cannot be negative').optional(),
    consumablesAmount: z.number().nonnegative('Consumables amount cannot be negative').optional(),
}).strict().refine(
    (data) => {
        // Либо items, либо totalAmount должны быть указаны. Сервер totalAmount не использует: суммы
        // закрытия считаются только из сохранённых позиций смены (R25-01); поле оставлено для старых клиентов.
        return (data.items && data.items.length > 0) || (data.totalAmount !== undefined && data.totalAmount !== null);
    },
    { message: 'Either items array or totalAmount must be provided' }
);

/**
 * Схема для проверки OTP WhatsApp
 */
export const verifyWhatsAppOtpSchema = z.object({
    phone: z.string().min(1, 'Phone number is required'),
    code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
    redirect: z.string().optional(),
}).strict();

/**
 * Схема для создания сессии WhatsApp
 */
export const createWhatsAppSessionSchema = z.object({
    phone: z.string().min(1, 'Phone number is required').optional(),
    userId: uuidSchema.optional(),
    redirect: z.string().optional(),
}).strict().refine(
    (data) => data.phone || data.userId,
    { message: 'Either phone or userId must be provided' }
);

/**
 * Схема для отметки посещения бронирования
 */
export const markAttendanceSchema = z.object({
    attended: z.boolean(),
}).strict();

/**
 * Схема для запроса отправки уведомлений о бронировании (POST /api/notify).
 * Соответствует NotifyRequest; тип события — hold | confirm | cancel (см. NOTIFICATIONS_PREFERENCES.md).
 */
export const notifyRequestSchema = z.object({
    type: z.enum(['hold', 'confirm', 'cancel']),
    booking_id: uuidSchema,
}).strict();

/**
 * Схема для данных Telegram авторизации
 */
export const telegramAuthDataSchema = z.object({
    id: z.number().int().positive(),
    hash: z.string().min(1),
    auth_date: z.number().int().positive(),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    username: z.string().optional(),
    photo_url: z.string().url().optional(),
}).strict();

/**
 * Схема для поиска пользователей
 */
export const usersSearchSchema = z.object({
    q: z.string().trim().min(1),
    page: z.number().int().optional().default(1),
    perPage: z.number().int().optional().default(50),
}).strict();

/** GET /api/dashboard/reports: an inclusive period of business days (default: the last 30 days), optional filters. */
export const reportsQuerySchema = z.object({
    from: dateStringSchema.optional(),
    to: dateStringSchema.optional(),
    branchId: uuidSchema.optional(),
    staffId: uuidSchema.optional(),
    locale: z.enum(['ru', 'ky', 'en']).optional(),
});

/** GET /api/dashboard/finance/cash-report: one business day (default: today), one branch or all. */
export const cashReportQuerySchema = z.object({
    date: dateStringSchema.optional(),
    branchId: uuidSchema.optional(),
}).strict();

/** GET /api/dashboard/finance/lines: shift lines of a period (at most 366 days), one branch or all. */
export const shiftLinesQuerySchema = z.object({
    dateFrom: dateStringSchema,
    dateTo: dateStringSchema,
    branchId: uuidSchema.optional(),
}).strict();

/** GET payouts of one master (manager or the master): a period of at most 366 days. */
export const staffPayoutsQuerySchema = z.object({
    dateFrom: dateStringSchema,
    dateTo: dateStringSchema,
}).strict();

/** GET /api/dashboard/finance/payouts: every master of the business for a period, one branch or all. */
export const businessPayoutsQuerySchema = shiftLinesQuerySchema;

/** GET /api/dashboard/finance/packages: package sales, visits and the advance of a period. */
export const visitPackageFinanceQuerySchema = shiftLinesQuerySchema;

/** POST /api/dashboard/visit-packages/uses/[id]/revert: why the visit is returned to the package. */
export const revertVisitPackageUseSchema = z.object({
    reason: z.string().trim().min(3).max(500),
}).strict();

/** POST /api/dashboard/staff/[id]/payouts: one append-only record (FINANCE_RULES «Выплаты мастерам»). */
export const recordStaffPayoutSchema = z.object({
    kind: z.enum(['payout', 'advance', 'correction']),
    amount: z.number().finite().min(-100000000).max(100000000),
    method: z.enum(['cash', 'card', 'transfer']),
    reason: z.string().max(500).nullable().optional(),
    /** When the money was handed over (ISO with offset); now when omitted. */
    paidAt: z.string().datetime({ offset: true }).optional(),
    branchId: uuidSchema.optional(),
}).strict();

/**
 * Схема для query параметров finance/all (период и дата)
 */
export const financeAllQuerySchema = z.object({
    period: z.enum(['day', 'month', 'year']).optional().default('day'),
    date: z.string().optional(),
    branchId: uuidSchema.optional(),
}).strict().superRefine((data, ctx) => {
    if (data.date) {
        if (data.period === 'day') {
            const parsed = dateStringSchema.safeParse(data.date);
            if (!parsed.success) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'Неверный формат даты. Ожидается YYYY-MM-DD для периода "день"',
                    path: ['date'],
                });
            }
        } else if (data.period === 'month') {
            const monthRegex = /^\d{4}-\d{2}$/;
            if (!monthRegex.test(data.date)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'Неверный формат даты. Ожидается YYYY-MM для периода "месяц"',
                    path: ['date'],
                });
            } else {
                const [year, month] = data.date.split('-').map(Number);
                if (!Number.isFinite(year) || !Number.isFinite(month) || year < 1900 || year > 2100 || month < 1 || month > 12) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: 'Месяц вне допустимого диапазона',
                        path: ['date'],
                    });
                }
            }
        } else if (data.period === 'year') {
            const yearRegex = /^\d{4}$/;
            if (!yearRegex.test(data.date)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'Неверный формат даты. Ожидается YYYY для периода "год"',
                    path: ['date'],
                });
            } else {
                const year = Number(data.date);
                if (!Number.isFinite(year) || year < 1900 || year > 2100) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: 'Год вне допустимого диапазона',
                        path: ['date'],
                    });
                }
            }
        }
    }
});

/**
 * Схема для query параметров staff/finance
 */
export const staffFinanceQuerySchema = z.object({
    staffId: uuidSchema.optional(),
    date: dateStringSchema.optional(),
}).strict();

/**
 * Схема для query параметров dashboard/staff/[id]/finance
 */
export const staffFinanceByIdQuerySchema = z.object({
    date: dateStringSchema.optional(),
}).strict();

const visitPackagePlanPrice = z.number().positive().max(100000000)
    .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6);
const visitPackageDiscountValue = z.number().finite().nonnegative('Значение скидки не может быть отрицательным').max(100000);

/**
 * The terms of a discount card (a plan without a price): percent 1..100 or a price per visit above 0
 * (20261227090000 visit_package_plans_card_discount_check). A prepaid plan (with a price) ignores them.
 * Returns the problem code, or null.
 */
export function visitPackageCardTermsProblem(terms: {
    price?: number | null;
    discount_type?: 'percent' | 'fixed_price' | null;
    discount_value?: number | null;
}): 'PLAN_DISCOUNT_REQUIRED' | 'PLAN_DISCOUNT_INVALID' | null {
    if (terms.price != null) return null;
    if (!terms.discount_type || terms.discount_value == null) return 'PLAN_DISCOUNT_REQUIRED';
    if (terms.discount_type === 'percent') return terms.discount_value >= 1 && terms.discount_value <= 100 ? null : 'PLAN_DISCOUNT_INVALID';
    return terms.discount_value > 0 ? null : 'PLAN_DISCOUNT_INVALID';
}

/**
 * Схема для создания/редактирования типа пакета визитов (visit_package_plans)
 */
export const visitPackagePlanSchema = z.object({
    name_ru: z.string().min(1, 'Название обязательно').max(200, 'Название слишком длинное'),
    name_ky: z.string().max(200).optional().nullable(),
    name_en: z.string().max(200).optional().nullable(),
    visit_count: z.number().int().positive('Количество визитов должно быть больше 0').max(1000),
    validity_days: z.number().int().positive('Срок действия в днях должен быть больше 0').max(3650),
    /**
     * Required for a discount card; optional and ignored for a prepaid plan (stored as percent 0). The card terms
     * are checked by the service (visitPackageCardTermsProblem), so the 400 carries details.code.
     */
    discount_type: z.enum(['percent', 'fixed_price']).optional(),
    discount_value: visitPackageDiscountValue.optional(),
    service_id: uuidSchema.optional().nullable(),
    branch_ids: z.array(uuidSchema).max(100).optional().nullable(),
    /** Sale price of the package (a prepayment); null or absent: a discount card (FINANCE_RULES «Пакеты визитов»). */
    price: visitPackagePlanPrice.optional().nullable(),
}).strict();

/**
 * Схема для PATCH типа пакета (все поля опциональны, кроме is_active при деактивации)
 */
export const visitPackagePlanPatchSchema = z.object({
    name_ru: z.string().min(1).max(200).optional(),
    name_ky: z.string().max(200).optional().nullable(),
    name_en: z.string().max(200).optional().nullable(),
    visit_count: z.number().int().positive().max(1000).optional(),
    validity_days: z.number().int().positive().max(3650).optional(),
    discount_type: z.enum(['percent', 'fixed_price']).optional(),
    discount_value: visitPackageDiscountValue.optional(),
    service_id: uuidSchema.optional().nullable(),
    branch_ids: z.array(uuidSchema).max(100).optional().nullable(),
    /** Sale price of the package (a prepayment); null or absent: a discount card (FINANCE_RULES «Пакеты визитов»). */
    price: visitPackagePlanPrice.optional().nullable(),
    is_active: z.boolean().optional(),
}).strict();

/**
 * Схема для продажи пакета клиенту (POST body)
 */
export const sellVisitPackageSchema = z.object({
    plan_id: uuidSchema,
    /** How the client paid for a priced package; cash when omitted. Ignored for a priceless plan. */
    payment_method: z.enum(['cash', 'card', 'transfer']).optional(),
    /** Branch of the sale: required when the business has more than one active branch (20261227090000). */
    branch_id: uuidSchema.optional(),
    /** The plan price the seller saw (null: a priceless plan); a different current price answers 409 PACKAGE_PRICE_CHANGED. */
    expected_price: z.number().finite().nonnegative().max(100000000).nullable().optional(),
    /** The confirmed phone / e-mail the desk found the client by (a client with no visit here yet). */
    client_phone: z.string().trim().min(5).max(32).optional(),
    client_email: z.string().trim().email().max(254).optional(),
}).strict();

/** POST /api/dashboard/visit-packages/[id]/cancel: cancel a sale and refund it (D2, FINANCE_RULES «Пакеты визитов»). */
export const cancelVisitPackageSchema = z.object({
    reason: z.string().trim().min(3).max(500),
    request_id: uuidSchema,
    /** The refund the confirm dialog showed; a different refund now answers 409 PACKAGE_REFUND_CHANGED. */
    expected_refund: z.number().finite().nonnegative().max(100000000).optional(),
}).strict();

/**
 * Схема для query GET /api/dashboard/visit-packages
 */
export const visitPackagesListQuerySchema = z.object({
    clientId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    /**
     * expired: everything not active (expired, used up or cancelled), kept for older clients;
     * expired_only: expired with visits left and not cancelled (the «Истёкшие» filter).
     */
    status: z.enum(['active', 'expired', 'expired_only', 'used_up', 'cancelled', 'all']).optional().default('all'),
}).strict();

