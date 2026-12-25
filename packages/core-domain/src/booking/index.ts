/**
 * Доменный модуль для бронирований и промоакций
 * 
 * Содержит чистые функции для:
 * - валидации данных бронирований
 * - преобразования структур БД в DTO
 * - работы с промоакциями
 * 
 * Не содержит зависимостей от Supabase-клиента или HTTP-слоя.
 */

// Типы
export type {
    BookingStatus,
    PromotionType,
    PromotionParams,
    PromotionApplied,
    CreateBookingParams,
    CreateGuestBookingParams,
    UpdateBookingStatusParams,
    PromotionApplicationResult,
} from './types';

// DTO
export type {
    BookingDto,
    PromotionDto,
} from './dto';

export {
    transformBookingToDto,
    normalizePromotionApplied,
    transformPromotionToDto,
} from './dto';

// Валидация
export type { BranchForBookingCheck } from './validation';
export {
    validateCreateBookingParams,
    validateCreateGuestBookingParams,
    validatePromotionParams,
    validateBranchForBooking,
    extractBookingId,
} from './validation';

// Booking limits (horizon, guest limits) for the UI
export type { BookingLimitErrorCode } from './limits';
export { BOOKING_HORIZON_DAYS, BOOKING_LIMIT_ERROR_KEYS, bookingLimitErrorKey } from './limits';

// The person a booking is made for
export { PERSON_NAME_MAX, normalizePersonName } from './visitor';

// What the client asks for with the visit
export { CLIENT_NOTE_MAX, normalizeClientNote } from './clientNote';

// The reason of a cancellation by the business
export type { CancelReason, CancelReasonCode, CancelledBy } from './cancellation';
export {
    CANCEL_REASON_CODES,
    CANCEL_REASON_TEXT_MAX,
    CANCEL_REASON_TEXT_MIN,
    buildCancelReason,
    cancelledBy,
    isCancelReasonCode,
    normalizeCancelReasonText,
} from './cancellation';

// Правила переходов статусов
export type { CanMarkAttendanceContext, CanChangeStatusOptions, ClientBookingActionsInput } from './statusTransitions';
export {
    ACTIVE_BOOKING_STATUSES,
    isActiveStatus,
    isTerminalStatus,
    canCancel,
    canConfirm,
    canMarkAttendance,
    canChangeStatus,
    clientBookingActions,
} from './statusTransitions';

// Application use-cases
export type {
    BookingCommandsPort,
    BookingNotificationPort,
    MarkAttendanceParams,
    MarkAttendanceDecision,
    BookingErrorKind,
    BookingError,
    CreateBookingResult,
} from './useCases';

export {
    createBookingUseCase,
    cancelBookingUseCase,
    confirmBookingUseCase,
    sendBookingNotificationsUseCase,
    decideMarkAttendanceUseCase,
} from './useCases';

