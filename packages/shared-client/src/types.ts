/**
 * Базовые типы DTO для клиентских приложений (web и mobile)
 * Типы бронирований/промо объявлены здесь, чтобы shared-client не зависел от workspace-пакета core-domain при установке (Vercel CI).
 */

/** Статусы бронирования */
export type BookingStatus = 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';

/** Типы промоакций */
export type PromotionType =
    | 'free_after_n_visits'
    | 'referral_free'
    | 'referral_discount_50'
    | 'birthday_discount'
    | 'first_visit_discount';

/** Применённая промоакция в бронировании */
export type PromotionApplied = {
    promotion_id?: string;
    promotion_type: PromotionType;
    promotion_title?: string;
    discount_percent?: number;
    discount_amount?: number;
    final_amount?: number;
    [key: string]: unknown;
};

/** Описание одной услуги в составе бронирования (для комплексов услуг) */
export type BookingServiceItem = {
    service_id: string;
    duration_min: number;
    order_index?: number;
    price_from?: number;
    price_to?: number;
};

/** DTO бронирования (упрощённая версия для API ответов) */
export type BookingDto = {
    id: string;
    biz_id: string;
    branch_id: string;
    service_id: string;
    /** Состав услуг визита; при отсутствующем массиве считать, что визит состоит из одной услуги service_id */
    services?: BookingServiceItem[];
    staff_id: string;
    client_id?: string | null;
    client_name?: string | null;
    client_phone?: string | null;
    client_email?: string | null;
    status: BookingStatus;
    start_at: string;
    end_at: string;
    expires_at?: string | null;
    created_at: string;
    promotion_applied?: PromotionApplied | null;
};

/** DTO запроса для quick-hold (v1) */
export type QuickHoldRequestDto = {
    biz_id: string;
    branch_id?: string;
    service_id: string;
    staff_id: string;
    start_at: string;
};

/** DTO ответа для quick-hold (v1) */
export type QuickHoldResponseDto = {
    booking_id: string;
    confirmed: boolean;
};

/** DTO промоакции */
export type PromotionDto = {
    id: string;
    branch_id: string;
    biz_id: string;
    promotion_type: PromotionType;
    title_ru: string;
    title_ky?: string | null;
    title_en?: string | null;
    description_ru?: string | null;
    description_ky?: string | null;
    description_en?: string | null;
    params: Record<string, unknown>;
    is_active: boolean;
    valid_from?: string | null;
    valid_to?: string | null;
    created_at: string;
    usage_count?: number;
};

// Дополнительные типы, специфичные для клиентских приложений

/** Базовый тип для слотов расписания */
export type Slot = {
    staff_id: string;
    branch_id: string;
    start_at: string;
    end_at: string;
};

/** Временной перевод мастера между филиалами */
export type TemporaryTransfer = {
    staff_id: string;
    branch_id: string;
    date: string;
};

/** Базовая информация о сотруднике */
export type StaffInfo = {
    id: string;
    branch_id: string;
    full_name?: string;
    email?: string | null;
    phone?: string | null;
};

/** Базовая информация о филиале */
export type BranchInfo = {
    id: string;
    biz_id: string;
    name: string;
    address?: string | null;
    is_active: boolean;
};

/** Базовая информация об услуге */
export type ServiceInfo = {
    id: string;
    biz_id: string;
    branch_id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    active: boolean;
};

/** Публичный DTO бизнеса для мобильного и веб-клиентов */
export type PublicBusinessDto = {
    id: string;
    name: string;
    slug: string;
    address: string | null;
    phones: string[] | null;
    categories: string[] | null;
    /**
     * @deprecated Always null since Ratings v2 (docs/RATINGS_V2.md): the internal work index is not public.
     * Kept so a released app reads null («Новый») instead of failing; use review_avg / review_count.
     */
    rating_score: number | null;
    /** Public review rating: Bayesian mean 1–5, NULL below three reviews; missing from an older server. */
    review_avg?: number | null;
    /** Reviews of paid bookings of the last 365 days; missing from an older server. */
    review_count?: number;
    /** The salon photo or logo (package 3); missing from an older server. */
    logo_url?: string | null;
    /**
     * The salon cover photo (20261221090000_business_cover): public URL, recommended 16:9, stored uncropped;
     * show it with object-fit: cover around the centre. null = no cover (fall back to the logo or the
     * monogram); missing from an older server.
     */
    cover_url?: string | null;
    /** Who the salon is for: women, men or all (docs/AUDIENCE_SPLIT.md); missing from an older server = all. */
    audience?: 'women' | 'men' | 'all';
};

/** One service of a booking (booking_services, in booking order). */
export type ClientBookingServiceDto = {
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number | null;
    /** The price list as it is now; only in the booking's details, absent from lists and older servers. */
    price_from?: number | null;
    price_to?: number | null;
};

/** A promotion applied to the booking (bookings.promotion_applied, written by booking commands). */
export type ClientBookingPromotionDto = {
    /** The Russian title recorded by the booking command (promotion_title), else the promotion type. */
    title: string | null;
    /**
     * Kyrgyz and English titles of the promotion (branch_promotions.title_ky/title_en); null when
     * not filled in or the promotion is no longer readable. Absent from older servers.
     */
    title_ky?: string | null;
    title_en?: string | null;
    discount_percent: number | null;
    /** Amount after the promotion, in som; null when the command did not record it. */
    final_amount: number | null;
};

/** The visit is paid with a visit package (bookings.subscription_applied). */
/**
 * bookings.subscription_applied as the client sees it (visit packages fix pack, 20261227090000).
 * prepaid: the covered service is paid from the package; payable_amount is what is still paid at the salon
 * (the services the package does not cover). A discount card: payable_amount = final_amount.
 * The fields after final_amount are optional only for responses of older servers.
 */
export type ClientBookingPackageDto = {
    name: string | null;
    name_ky?: string | null;
    name_en?: string | null;
    kind?: 'prepaid' | 'discount_card';
    prepaid?: boolean;
    final_amount: number | null;
    payable_amount?: number | null;
    discount_amount?: number | null;
    remaining_after?: number | null;
    visits_total?: number | null;
};

/** The client's own review of the visit. */
export type ClientBookingReviewDto = {
    id: string;
    rating: number;
    comment: string | null;
};

/** Paging of GET /api/mobile/bookings (offset-based, newest start first). */
export type ClientBookingsPageDto = {
    offset: number;
    limit: number;
    has_more: boolean;
    next_offset: number | null;
};

/**
 * Additive fields of the cabinet list and details (C11). All are absent from older servers, so
 * every reader treats a missing field as "unknown" and keeps the old rendering.
 */
export type ClientBookingExtrasDto = {
    /** All services of a multi-service booking, in order; absent or empty for older rows. */
    services?: ClientBookingServiceDto[];
    promotion?: ClientBookingPromotionDto | null;
    package?: ClientBookingPackageDto | null;
    /** The client's review; only in the client's own view. */
    review?: ClientBookingReviewDto | null;
    /** The client may leave a review now (own booking, paid, visit started, no review yet). */
    can_review?: boolean;
    /** A visit from the live queue (docs/WALK_IN_QUEUE.md): its time is an estimate and its place is followed in «Моя очередь». Absent otherwise. */
    walk_in?: boolean;
    /**
     * «Записаться снова» for a completed (`paid`) visit in the client's own view (docs/REBOOK.md);
     * null for other statuses, other viewers or a business that takes no online bookings. Absent
     * from older servers.
     */
    rebook?: ClientBookingRebookDto | null;
};

/** What «Записаться снова» opens: the time step, the master step or the business page. */
export type ClientBookingRebookDto = {
    action: 'slots' | 'choose_staff' | 'business_page';
    /** branch_id and service_ids are empty for `business_page`; staff_id is null unless `slots`. */
    preset: { branch_id: string | null; staff_id: string | null; service_ids: string[] };
};

/** Элемент списка броней в мобильном/веб-кабинете клиента */
export type ClientBookingListItemDto = ClientBookingExtrasDto & {
    id: string;
    start_at: string;
    end_at: string;
    status: BookingStatus;
    service: {
        name_ru: string | null;
        /** services.name_ky/name_en; absent from older servers. */
        name_ky?: string | null;
        name_en?: string | null;
    } | null;
    staff: {
        full_name: string | null;
    } | null;
    branch: {
        name: string | null;
        address: string | null;
    } | null;
    business: {
        name: string | null;
        slug?: string | null;
        /** IANA zone of the business (businesses.tz, validated; Asia/Bishkek when unset). Absent from older servers. */
        tz?: string;
    } | null;
};

/**
 * Who reads the booking details (B1): the client, the booking's own active master, or an owner,
 * admin or manager of the business. Staff viewers get no client-only actions and no review.
 */
export type BookingDetailsViewerRole = 'client' | 'staff' | 'manager';

/** Why the business cancelled (docs/BOOKING_CANCELLATION.md); the codes of core-domain CANCEL_REASON_CODES. */
export type BookingCancelReasonCode = 'master_unavailable' | 'client_asked' | 'business_closed' | 'mistake' | 'other';

/** A cancelled booking as anyone who may open it sees it: the side that cancelled and the reason, no names. */
export type BookingCancellationDto = {
    by: 'client' | 'business' | 'system';
    /** null: not stated (an app of before the change, the live queue, a client). */
    reason_code: BookingCancelReasonCode | null;
    /** The typed reason of `other`; null once the client's data was deleted. */
    reason_text: string | null;
};

/** One change of a booking's status, start or master; the team only (GET /api/bookings/{id}/history). */
export type BookingHistoryEventDto = {
    id: string;
    kind: 'confirmed' | 'restored' | 'attended' | 'no_show' | 'cancelled' | 'moved' | 'staff_changed'
        | 'cancel_requested' | 'cancel_declined' | 'cancel_withdrawn';
    at: string;
    /** 'manager' only in events written before the role was retired (bookingActorRole). */
    actor_role: 'client' | 'owner' | 'admin' | 'manager' | 'branch_admin' | 'master' | 'platform' | 'system';
    /** The team member's name; null for a client, the system and a deleted account. */
    actor_name: string | null;
    via: 'client' | 'cabinet' | 'whatsapp' | 'queue' | 'shift' | 'job' | 'desk';
    reason_code: BookingCancelReasonCode | null;
    reason_text: string | null;
    old_start_at: string | null;
    new_start_at: string | null;
    old_staff_name: string | null;
    new_staff_name: string | null;
    /** A move by the business: the salon told the client itself. Absent from older servers, null for everything else. */
    client_told?: boolean | null;
    /** The client cancelled right after the business moved the booking. */
    after_move?: boolean;
    /** «Выполнено» or «Не пришёл» corrected by the owner (20261231660000), not the first mark. */
    correction?: boolean;
};

/** A finished visit whose status may still be corrected: the owner does it (`allowed`), the rest of the team reads until when. */
export type BookingCorrectionDto = { to: 'paid' | 'no_show'; until: string; allowed: boolean };

export type VisitPaymentMethod = 'cash' | 'card' | 'transfer';
/** Without `apply` it only asks what would change. `amount`: the price of the visit before its discount; `revision`: of the shift that was seen. */
export type BookingCorrectionRequestDto = { attended: boolean; apply?: true; amount?: number; payment_method?: VisitPaymentMethod; revision?: number };

/** The money of one shift: the turnover, the master's part and the business's. */
export type ShiftMoneyDto = { total: number; master: number; salon: number };

/**
 * What correcting the status of a finished visit changes (POST /api/bookings/{id}/correct-status, docs/FINANCE_RULES.md): asked
 * first, then done with `apply`.
 */
export type BookingCorrectionResultDto = {
    booking_id: string;
    status: 'paid' | 'no_show';
    /** False for the question, and when the booking already had this status. */
    applied: boolean;
    already: boolean;
    until: string | null;
    /** The shift is counted again; it already has the visit, entered by hand; its open shift takes the visit as always; no money. */
    money: 'moved' | 'entered' | 'to_enter' | 'none';
    /** Given back to the client (to «Не пришёл») or used (to «Выполнено»). */
    benefit: { kind: 'package' | 'promotion'; name_ru: string | null; name_ky: string | null; name_en: string | null } | null;
    /** The line that leaves the shift or enters it. `restored`: an earlier correction took it out, and it returns as it was. */
    line: { amount: number; discount: number; tips: number; consumables: number; payment_method: string; restored: boolean;
        /** The part of the line a gift certificate pays; absent before 20261231930000. */
        certificate?: number;
        /** What the certificate paid for this line before and cannot pay any more: the guest owes it. */
        certificate_short?: number;
    } | null;
    /** The owner gives the price of the visit, before its discount; `base` is the one counted here, 0 when nothing says it. */
    sum: { base: number } | null;
    shift: {
        id: string; day: string; status: 'open' | 'closed';
        /** The shift the owner saw: sent back with `apply`. */
        revision: number;
        before: ShiftMoneyDto | null; after: ShiftMoneyDto | null;
    } | null;
};

/** The open «Не смогу принять» of a booking (docs/BOOKING_CANCELLATION.md); the team only. */
export type BookingHistoryRequestDto = {
    id: string;
    at: string;
    /** The master who asked; null once their account was deleted. */
    staff_name: string | null;
    /** The reader asked it. */
    mine: boolean;
    reason_code: BookingCancelReasonCode;
    reason_text: string | null;
};

/** What the reader may do with the booking now; the server checks again. */
export type BookingHistoryActionsDto = {
    can_cancel: boolean; can_request: boolean; can_withdraw: boolean; can_decide: boolean;
    /** The team may move it to another time or master; absent from a server of before the moves. */
    can_move?: boolean;
};

/**
 * A booking the business moved, as its client sees it (docs/BOOKING_CANCELLATION.md): where it was and where it is now.
 * Null once the booking changed again, was cancelled or took place.
 */
export type BookingMoveDto = {
    old_start_at: string;
    old_end_at: string;
    start_at: string;
    end_at: string;
    staff_changed: boolean;
    old_staff_name: string | null;
    new_staff_name: string | null;
    reason_code: BookingCancelReasonCode | null;
    reason_text: string | null;
};

/** One day for moving a booking (GET /api/bookings/{id}/move): the masters who can take it and their free starts. */
export type BookingMoveOptionsDto = {
    day: string;
    tz: string;
    start_at: string;
    end_at: string;
    /** The booking's own master first, also without free time; another master only with some. */
    staff: { id: string; name: string; current: boolean; starts: string[] }[];
    /** Whether a message reaches the client; if not, the salon tells them itself before the move. */
    client_reachable: boolean;
    client_phone: string | null;
};

export type BookingHistoryDto = {
    created_at: string;
    /**
     * Who made the booking (20261231290000), apart from the events: an installed app knows only the kinds it was built with.
     * Null for a booking made before it was written down; absent from an older server.
     */
    created_by?: Pick<BookingHistoryEventDto, 'actor_role' | 'actor_name' | 'via'> | null;
    events: BookingHistoryEventDto[];
    /** Absent from a server of before the requests; null when none is open. */
    request?: BookingHistoryRequestDto | null;
    actions?: BookingHistoryActionsDto | null;
    /** «Выполнено» or «Не пришёл» may still be corrected; null when it may not, absent from a server of before 20261231660000. */
    correction?: BookingCorrectionDto | null;
};

/** One open request in the list of a business (GET /api/bookings/cancel-requests). */
export type BookingCancelRequestRowDto = {
    id: string;
    booking_id: string;
    at: string;
    start_at: string;
    end_at: string;
    client_name: string | null;
    staff_name: string | null;
    branch_name: string | null;
    service_name_ru: string | null;
    service_name_ky: string | null;
    service_name_en: string | null;
    reason_code: BookingCancelReasonCode;
    reason_text: string | null;
    can_decide: boolean;
    mine: boolean;
};

/** «Кто может отменять записи клиентов» (GET, PUT /api/dashboard/booking-cancel-setting). */
export type BookingCancelSettingDto = {
    /** managers: the owner, admins and managers; masters: also each master, their own bookings. */
    cancel_by: 'managers' | 'masters';
    /** Only the owner changes it. */
    can_edit: boolean;
};

/** DTO деталей бронирования для мобильного приложения */
export type ClientBookingDetailsDto = ClientBookingExtrasDto & {
    id: string;
    start_at: string;
    end_at: string;
    status: BookingStatus;
    service: {
        name_ru: string;
        /** services.name_ky/name_en; absent from older servers. */
        name_ky?: string | null;
        name_en?: string | null;
        duration_min: number;
        price_from: number | null;
        price_to: number | null;
    } | null;
    staff: {
        full_name: string;
    } | null;
    branch: {
        name: string;
        address: string | null;
        /** Branch coordinates for the map and directions; absent from older servers. */
        lat?: number | null;
        lon?: number | null;
    } | null;
    business: {
        name: string;
        slug?: string;
        /** The branch's phone first, else the business's. */
        phones: string[];
        /** The WhatsApp number of the branch or the business; absent without one and from older servers (then `phones[0]`). */
        whatsapp?: string;
        /** IANA zone of the business (businesses.tz, validated; Asia/Bishkek when unset). Absent from older servers. */
        tz?: string;
    } | null;
    /** The booking's business, branch and master: the reschedule slots are theirs. Absent from older servers. */
    biz_id?: string;
    branch_id?: string;
    staff_id?: string;
    /** The booking's service ids, sorted (booking_services, else service_id): the reschedule day counts. Absent from older servers. */
    service_ids?: string[];
    /** A promotion or package is applied: the business, not the client, reschedules it. Absent from older servers. */
    benefit_applied?: boolean;
    /** Absent from older servers, which served only the client. */
    viewer_role?: BookingDetailsViewerRole;
    /** The client's name, as the staff screens show it; only for staff viewers. */
    client_name?: string | null;
    /** The client's own booking for someone else: the person who comes. */
    visitor_name?: string;
    /** What the client asked for with this visit: for the client and for the team. Absent without one and from older servers. */
    client_note?: string;
    /** Only for a cancelled booking; null when cancelled before the history existed. Absent from older servers. */
    cancellation?: BookingCancellationDto | null;
    /** Set while the booking is where the business moved it; the client only. Absent from older servers. */
    move?: BookingMoveDto | null;
    /**
     * The client's confirmed visit ahead lies on a day closed under it (master absent or branch closed, «Закрыть и решить
     * позже»): show «Салон уточняет время», not «Подтверждено». Absent for other viewers, statuses and older servers.
     */
    day_closed?: boolean;
};

