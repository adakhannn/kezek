/**
 * Событийная модель для воронок бронирования
 *
 * Отслеживает события без привязки к PII (персональным данным)
 */

import { logWarnSafe } from './logSafe';

export type FunnelEventType =
    | 'business_view'           // Просмотр бизнеса (публичный поток)
    | 'branch_select'           // Выбор филиала
    | 'service_select'          // Выбор услуги
    | 'staff_select'            // Выбор мастера
    | 'slot_select'             // Выбор слота
    | 'booking_success'         // Успешная бронь
    | 'booking_abandon';        // Отказ от бронирования

export type FunnelSource = 'public' | 'quickdesk';

/**
 * The website sends its funnel session with a booking request; the server records the public
 * booking_success itself when the booking is created (a browser beacon sent right before the
 * redirect to the receipt was lost). The app does not send it, so app bookings stay out of the web funnel.
 */
export const FUNNEL_SESSION_HEADER = 'X-Funnel-Session';

export type FunnelEvent = {
    event_type: FunnelEventType;
    source: FunnelSource;
    biz_id: string;
    branch_id?: string | null;
    service_id?: string | null;
    /** Для комплексов: все выбранные услуги (ID); для обратной совместимости service_id остаётся основной/первой услугой */
    service_ids?: string[];
    /** Количество выбранных услуг (для агрегаций без джойна по массиву) */
    services_count?: number;
    staff_id?: string | null;
    slot_start_at?: string | null;
    booking_id?: string | null;
    session_id: string;          // Анонимный ID сессии (без PII)
    user_agent?: string | null;
    referrer?: string | null;
    timestamp: string;
    metadata?: Record<string, unknown> | null;
};

/** Up to this many steps go in one request (the server takes at most 10: FUNNEL_BATCH_MAX). */
const FUNNEL_BATCH_SIZE = 10;
/** A step waits this long for the next ones before the batch is sent. */
export const FUNNEL_FLUSH_DELAY_MS = 4000;

const queue: FunnelEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

async function postBatch(events: FunnelEvent[]): Promise<void> {
    try {
        const response = await fetch('/api/funnel-events', {
            method: 'POST',
            // Sent also while the page is being left (pagehide) and right before a navigation.
            keepalive: true,
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ events }),
        });

        if (!response.ok) {
            logWarnSafe('FunnelEvents', 'Failed to track funnel events', { eventTypes: events.map((event) => event.event_type), status: response.status });
        }
    } catch (error) {
        // Не блокируем основной поток при ошибках отслеживания
        logWarnSafe('FunnelEvents', 'Error tracking funnel events', {
            eventTypes: events.map((event) => event.event_type),
            error: error instanceof Error ? { name: error.name, message: error.message } : error,
        });
    }
}

/** Sends every queued step now, FUNNEL_BATCH_SIZE per request. */
export async function flushFunnelEvents(): Promise<void> {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
    while (queue.length > 0) {
        await postBatch(queue.splice(0, FUNNEL_BATCH_SIZE));
    }
}

function listenForLeave() {
    if (listening || typeof window === 'undefined') return;
    listening = true;
    window.addEventListener('pagehide', () => { void flushFunnelEvents(); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flushFunnelEvents();
    });
}

/**
 * Ставит событие воронки в очередь; шаги одного визита уходят одним запросом (аудит A14): через
 * FUNNEL_FLUSH_DELAY_MS после первого шага, при FUNNEL_BATCH_SIZE шагах, когда страницу закрывают или прячут.
 * Не содержит PII - только анонимные идентификаторы.
 */
export async function trackFunnelEvent(event: Omit<FunnelEvent, 'timestamp'>): Promise<void> {
    queue.push({ ...event, timestamp: new Date().toISOString() });
    listenForLeave();
    if (queue.length >= FUNNEL_BATCH_SIZE) {
        await flushFunnelEvents();
        return;
    }
    if (!flushTimer) flushTimer = setTimeout(() => { void flushFunnelEvents(); }, FUNNEL_FLUSH_DELAY_MS);
}

/** Tests only. */
export function __resetFunnelQueueForTests(): void {
    queue.length = 0;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
}

/**
 * Генерирует или получает анонимный ID сессии
 * Хранится в sessionStorage (не localStorage для безопасности)
 */
export function getSessionId(): string {
    if (typeof window === 'undefined') {
        return 'server-session';
    }

    const key = 'funnel_session_id';
    let sessionId = sessionStorage.getItem(key);

    if (!sessionId) {
        // Генерируем случайный ID (не содержит PII)
        sessionId = `session_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
        sessionStorage.setItem(key, sessionId);
    }

    return sessionId;
}

