/**
 * Business isolation (audit A12): the routes of the cabinet that take the id of a record from the path. The service client
 * of these routes passes by RLS, so one forgotten check of the business is a leak.
 *
 * - `ISOLATION_CASES` are called by business-isolation.spec.ts as the owner of business A with the ids of business B: the
 *   answer must be 403 or 404 and the rows of B must stay as they were.
 * - `NOT_IN_MATRIX` names every other such route and why it is not called there.
 *
 * isolationMatrix.test.ts walks the route files: a new route with an id must be added to one of the two lists.
 */
export type ForeignId =
    | 'branch' | 'service' | 'staff' | 'booking' | 'promotion' | 'plan' | 'package' | 'packageUse' | 'shift'
    | 'invoice' | 'supplyItem' | 'supplyRound' | 'dayOffClaim' | 'certificate';

/** Ids in `path` and `body` are written as `{name}` (business B) or `{own:name}` (business A). */
export type IsolationCase = {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    /** The folder of the route under src/app/api. */
    route: string;
    path: string;
    body?: unknown;
    /** The section is behind this switch of the server: called only where it is 'true' (CI runs without them, so run locally with it). */
    needs?: string;
};

const reason = { reason_code: 'business_closed' };
const tomorrowNoon = '{tomorrowNoon}';
const UUID = '9b2f7a52-7a0c-4d7e-9a53-0f6f1d2c3b4a';

export const ISOLATION_CASES: IsolationCase[] = [
    // Bookings
    { method: 'POST', route: 'bookings/[id]/cancel', path: 'bookings/{booking}/cancel', body: reason },
    { method: 'POST', route: 'bookings/[id]/confirm', path: 'bookings/{booking}/confirm' },
    { method: 'POST', route: 'bookings/[id]/correct-status', path: 'bookings/{booking}/correct-status', body: { attended: false, apply: true } },
    { method: 'GET', route: 'bookings/[id]/history', path: 'bookings/{booking}/history' },
    { method: 'POST', route: 'bookings/[id]/mark-attendance', path: 'bookings/{booking}/mark-attendance', body: { attended: true } },
    { method: 'GET', route: 'bookings/[id]/move', path: 'bookings/{booking}/move?day={tomorrow}' },
    { method: 'POST', route: 'bookings/[id]/move', path: 'bookings/{booking}/move', body: { ...reason, start_at: tomorrowNoon, staff_id: '{staff}' } },
    { method: 'POST', route: 'bookings/[id]/cancel-request', path: 'bookings/{booking}/cancel-request', body: { action: 'request', ...reason } },
    { method: 'POST', route: 'bookings/[id]/reschedule', path: 'bookings/{booking}/reschedule', body: { start_at: tomorrowNoon } },
    { method: 'POST', route: 'bookings/[id]/review-link', path: 'bookings/{booking}/review-link' },
    { method: 'POST', route: 'dashboard/bookings/[id]/promotion/revert', path: 'dashboard/bookings/{booking}/promotion/revert', body: { reason: 'Проверка изоляции' } },
    // Branches and promotions
    { method: 'GET', route: 'dashboard/branches/[branchId]', path: 'dashboard/branches/{branch}' },
    { method: 'POST', route: 'branches/[id]/update', path: 'branches/{branch}/update', body: { name: 'Взлом' } },
    { method: 'POST', route: 'branches/[id]/delete', path: 'branches/{branch}/delete' },
    { method: 'GET', route: 'branches/[id]/schedule', path: 'branches/{branch}/schedule' },
    { method: 'POST', route: 'branches/[id]/schedule', path: 'branches/{branch}/schedule', body: { schedule: [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, intervals: [{ start: '10:00', end: '11:00' }], breaks: [] })) } },
    { method: 'GET', route: 'dashboard/branches/[branchId]/promotions', path: 'dashboard/branches/{branch}/promotions' },
    { method: 'POST', route: 'dashboard/branches/[branchId]/promotions', path: 'dashboard/branches/{branch}/promotions', body: { promotion_type: 'first_visit_discount', params: { discount_percent: 50 }, title_ru: 'Взлом' } },
    { method: 'PATCH', route: 'dashboard/branches/[branchId]/promotions/[promotionId]', path: 'dashboard/branches/{branch}/promotions/{promotion}', body: { title_ru: 'Взлом' } },
    { method: 'DELETE', route: 'dashboard/branches/[branchId]/promotions/[promotionId]', path: 'dashboard/branches/{branch}/promotions/{promotion}' },
    // The own branch in the path does not open somebody else's promotion.
    { method: 'PATCH', route: 'dashboard/branches/[branchId]/promotions/[promotionId]', path: 'dashboard/branches/{own:branch}/promotions/{promotion}', body: { title_ru: 'Взлом' } },
    { method: 'DELETE', route: 'dashboard/branches/[branchId]/promotions/[promotionId]', path: 'dashboard/branches/{own:branch}/promotions/{promotion}' },
    // Services
    { method: 'GET', route: 'dashboard/services/[id]', path: 'dashboard/services/{service}' },
    { method: 'POST', route: 'services/[id]/update', path: 'services/{service}/update', body: { name_ru: 'Взлом', duration_min: 30, price_from: 1, price_to: 1, active: true, branch_id: '{branch}', branch_ids: ['{branch}'] } },
    { method: 'POST', route: 'services/[id]/delete', path: 'services/{service}/delete' },
    { method: 'PUT', route: 'dashboard/services/[id]/masters', path: 'dashboard/services/{service}/masters', body: { staff_id: '{own:staff}', enabled: true } },
    { method: 'PUT', route: 'dashboard/services/[id]/masters', path: 'dashboard/services/{own:service}/masters', body: { staff_id: '{staff}', enabled: true } },
    { method: 'PUT', route: 'dashboard/services/[id]/return-reminder', path: 'dashboard/services/{service}/return-reminder', body: { mode: 'days', days: 30 }, needs: 'RETURN_REMINDERS_ENABLED' },
    // Masters
    { method: 'GET', route: 'dashboard/staff/[id]', path: 'dashboard/staff/{staff}' },
    { method: 'GET', route: 'dashboard/staff/[id]/schedule-context', path: 'dashboard/staff/{staff}/schedule-context' },
    { method: 'POST', route: 'staff/[id]/update', path: 'staff/{staff}/update', body: { full_name: 'Взлом', branch_id: '{branch}', is_active: true, percent_master: 90, percent_salon: 10 } },
    { method: 'POST', route: 'staff/[id]/delete', path: 'staff/{staff}/delete' },
    { method: 'POST', route: 'staff/[id]/dismiss', path: 'staff/{staff}/dismiss' },
    { method: 'POST', route: 'staff/[id]/restore', path: 'staff/{staff}/restore' },
    { method: 'POST', route: 'staff/[id]/transfer', path: 'staff/{staff}/transfer', body: { expected_branch_id: '{branch}', target_branch_id: '{own:branch}' } },
    { method: 'POST', route: 'staff/[id]/invitation/cancel', path: 'staff/{staff}/invitation/cancel' },
    { method: 'POST', route: 'staff/[id]/invitation/link', path: 'staff/{staff}/invitation/link' },
    { method: 'POST', route: 'staff/[id]/account/detach', path: 'staff/{staff}/account/detach' },
    { method: 'GET', route: 'staff/[id]/schedule', path: 'staff/{staff}/schedule' },
    { method: 'POST', route: 'staff/[id]/schedule', path: 'staff/{staff}/schedule', body: { action: 'reset-day', from: '{tomorrow}', expectedRevision: 0 } },
    { method: 'GET', route: 'staff/[id]/time-off', path: 'staff/{staff}/time-off' },
    { method: 'POST', route: 'staff/[id]/time-off', path: 'staff/{staff}/time-off', body: { from: '{tomorrow}', to: '{tomorrow}' } },
    { method: 'PATCH', route: 'staff/[id]/time-off', path: 'staff/{staff}/time-off', body: { id: UUID } },
    { method: 'POST', route: 'dashboard/days-off/[id]/cancel', path: 'dashboard/days-off/{dayOffClaim}/cancel', body: {}, needs: 'DAY_OFF_PICKS_ENABLED' },
    { method: 'POST', route: 'dashboard/days-off/[id]/keep', path: 'dashboard/days-off/{dayOffClaim}/keep', body: {}, needs: 'DAY_OFF_PICKS_ENABLED' },
    // Shifts and money
    { method: 'POST', route: 'dashboard/staff/[id]/shift/open', path: 'dashboard/staff/{staff}/shift/open' },
    { method: 'POST', route: 'dashboard/staff/[id]/shift/close', path: 'dashboard/staff/{staff}/shift/close', body: {} },
    { method: 'POST', route: 'dashboard/staff-shifts/[id]/update-hours', path: 'dashboard/staff-shifts/{shift}/update-hours', body: { hours_worked: 1, expectedRevision: 0 } },
    { method: 'GET', route: 'dashboard/staff/[id]/finance', path: 'dashboard/staff/{staff}/finance' },
    { method: 'GET', route: 'dashboard/staff/[id]/finance/stats', path: 'dashboard/staff/{staff}/finance/stats' },
    { method: 'GET', route: 'dashboard/finance/[id]/stats', path: 'dashboard/finance/{staff}/stats' },
    { method: 'GET', route: 'dashboard/staff/[id]/finance/audit-log', path: 'dashboard/staff/{staff}/finance/audit-log' },
    { method: 'GET', route: 'dashboard/staff/[id]/payouts', path: 'dashboard/staff/{staff}/payouts?dateFrom={yesterday}&dateTo={tomorrow}' },
    { method: 'POST', route: 'dashboard/staff/[id]/payouts', path: 'dashboard/staff/{staff}/payouts', body: { kind: 'payout', amount: 100, method: 'cash' } },
    // Visit packages: the plan, the sale, the refund, a paid visit
    { method: 'PATCH', route: 'dashboard/visit-package-plans/[id]', path: 'dashboard/visit-package-plans/{plan}', body: { name_ru: 'Взлом' } },
    { method: 'POST', route: 'dashboard/clients/[clientId]/visit-packages', path: 'dashboard/clients/{own:client}/visit-packages', body: { plan_id: '{plan}' } },
    { method: 'POST', route: 'dashboard/visit-packages/[id]/cancel', path: 'dashboard/visit-packages/{package}/cancel', body: { reason: 'Проверка изоляции', request_id: UUID } },
    { method: 'POST', route: 'dashboard/visit-packages/uses/[id]/revert', path: 'dashboard/visit-packages/uses/{packageUse}/revert', body: { reason: 'Проверка изоляции' } },
    // Gift certificates: the card, a longer term, a new code, the refund. The version and the sum are those of B's row: only the owner of it is missing
    { method: 'GET', route: 'dashboard/gift-certificates/[id]', path: 'dashboard/gift-certificates/{certificate}' },
    { method: 'POST', route: 'dashboard/gift-certificates/[id]/extend', path: 'dashboard/gift-certificates/{certificate}/extend', body: { version: 1, validUntil: '{nextYears}' } },
    { method: 'POST', route: 'dashboard/gift-certificates/[id]/reissue', path: 'dashboard/gift-certificates/{certificate}/reissue', body: { version: 1 } },
    { method: 'POST', route: 'dashboard/gift-certificates/[id]/cancel', path: 'dashboard/gift-certificates/{certificate}/cancel', body: { version: 1, reason: 'Проверка изоляции', expectedRefund: 1000 } },
    // Kelchi's own invoices to the salon
    { method: 'GET', route: 'dashboard/billing/invoices/[id]', path: 'dashboard/billing/invoices/{invoice}' },
    { method: 'POST', route: 'dashboard/billing/invoices/[id]/report-payment', path: 'dashboard/billing/invoices/{invoice}/report-payment', body: { method: 'qr', paid_on: '{yesterday}' } },
    // Supplies, walk-in queue
    { method: 'GET', route: 'dashboard/supplies/history/[roundId]', path: 'dashboard/supplies/history/{supplyRound}', needs: 'SUPPLIES_ENABLED' },
    { method: 'PATCH', route: 'dashboard/supplies/items/[id]', path: 'dashboard/supplies/items/{supplyItem}', body: { name: 'Взлом' }, needs: 'SUPPLIES_ENABLED' },
    { method: 'POST', route: 'dashboard/supplies/items/[id]/also', path: 'dashboard/supplies/items/{supplyItem}/also', needs: 'SUPPLIES_ENABLED' },
    { method: 'POST', route: 'dashboard/supplies/items/[id]/status', path: 'dashboard/supplies/items/{supplyItem}/status', body: { status: 'bought', clientOpId: UUID }, needs: 'SUPPLIES_ENABLED' },
    { method: 'GET', route: 'dashboard/queue/staff/[staffId]', path: 'dashboard/queue/staff/{staff}' },
    { method: 'POST', route: 'dashboard/queue/staff/[staffId]/call-next', path: 'dashboard/queue/staff/{staff}/call-next' },
];

/** `route` or, with a trailing `/`, every route below the folder. */
export const NOT_IN_MATRIX: Array<{ route: string; why: string }> = [
    { route: 'administrator/', why: 'The caller is an administrator, not an owner: the database checks the branches (administratorDesk.test.ts, administrator.spec.ts).' },
    { route: 'reception/', why: 'Works on a connected tablet from a screen opened by a phone; the tablet belongs to one branch (test-reception-desk-isolated, probe-reception-by-phone).' },
    { route: 'staff/me/', why: 'The master\'s own records, found by the card of the caller.' },
    { route: 'staff/queue/', why: 'The master\'s own queue: walk_in_queue commands and the QR of a visit check the card of the caller.' },
    { route: 'staff-invitations/', why: 'The invited person\'s own invitation.' },
    { route: 'mobile/bookings/[id]', why: 'Reads one booking for its client, master or manager: mobileBookingsService.test.ts.' },
    { route: 'bookings/[id]/mark-own-visit', why: 'Allowed to the master of the visit: its rules are in markAttendanceHttpService.test.ts.' },
    { route: 'bookings/[id]/telegram-reminders', why: 'For a guest who holds the link of the booking; it returns only a Telegram link.' },
    { route: 'bookings/[id]/guest-cancel', why: 'For a guest who holds the link and knows the end of the phone: guestCancelHttpService.test.ts and booking-events-checks.sql.' },
    { route: 'bookings/[id]/calendar', why: 'The public receipt of one booking as a calendar file: the id of the booking is its key.' },
    { route: 'dashboard/queue/[id]/', why: 'The queue table is closed even to the service key, so no row can be written here: walkInQueueHttp.test.ts.' },
    { route: 'client-chats/', why: 'The chat tables are closed even to the service key: test-client-chat-staff-isolated.' },
    { route: 'dashboard/assistant/drafts/[id]/', why: 'The cabinet assistant is switched off (CABINET_ASSISTANT_ENABLED): test-assistant-booking-drafts-isolated.' },
    { route: 'dashboard/schedule/time-off-requests/[id]', why: 'The table is closed even to the service key: timeOffRequestsRoutes.test.ts.' },
    { route: 'dashboard/administrators/', why: 'The id is a person, not a record of a business: the command is given the business of the caller.' },
    { route: 'dashboard/reception/', why: 'Behind DESK_PIN_SECRET: test-reception-desk-isolated.' },
    { route: 'business-role-applications/[id]', why: 'The applicant\'s own application.' },
    { route: 'me/favorites/[branchId]', why: 'The client\'s own list of public branches.' },
    { route: 'queue/[id]/leave', why: 'The client\'s own place in the queue.' },
    { route: 'queue/[id]/here', why: 'The same: walk_in_client_here takes the caller as the client of the place.' },
    { route: 'public/salons/', why: 'Public: the salon is named by its address, a draft belongs to the caller.' },
    { route: 'weekly-digest/unsubscribe/[token]', why: 'A signed link, not an id.' },
    { route: '[...path]', why: 'Answers 404 for unknown addresses.' },
];
