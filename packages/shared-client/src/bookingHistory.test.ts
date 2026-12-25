import { bookingActorRole, bookingEventReason, bookingEventVia, bookingMoveNeedsCall, moveReason } from './bookingHistory';

const event = { kind: 'cancelled', actor_role: 'manager', via: 'cabinet', reason_code: null, reason_text: null } as const;

describe('booking history lines', () => {
    test('a cancellation by the business always says the reason or that it was not stated', () => {
        expect(bookingEventReason({ ...event, reason_code: 'mistake' })).toEqual({ kind: 'code', code: 'mistake' });
        expect(bookingEventReason({ ...event, reason_code: 'other', reason_text: 'Отключили воду' })).toEqual({ kind: 'text', text: 'Отключили воду' });
        expect(bookingEventReason({ ...event, reason_code: 'other' })).toEqual({ kind: 'not_stated' });
        expect(bookingEventReason(event)).toEqual({ kind: 'not_stated' });
    });

    test('an event of the retired role manager reads as the administrator; other roles stay', () => {
        expect(bookingActorRole('manager')).toBe('admin');
        for (const role of ['owner', 'admin', 'branch_admin', 'master', 'client', 'platform', 'system'] as const) expect(bookingActorRole(role)).toBe(role);
    });

    test('nobody is asked for a reason where none is given', () => {
        expect(bookingEventReason({ ...event, actor_role: 'client', via: 'client' })).toBeNull();
        expect(bookingEventReason({ ...event, actor_role: 'system', via: 'job' })).toBeNull();
        expect(bookingEventReason({ ...event, via: 'queue' })).toBeNull();
        expect(bookingEventReason({ ...event, kind: 'no_show' })).toBeNull();
    });

    test('a move says its reason when the business made it, and nothing for the client\'s own', () => {
        expect(bookingEventReason({ ...event, kind: 'moved', reason_code: 'mistake' })).toEqual({ kind: 'code', code: 'mistake' });
        expect(bookingEventReason({ ...event, kind: 'staff_changed' })).toBeNull();
        expect(bookingEventReason({ ...event, kind: 'moved', actor_role: 'client', via: 'client' })).toBeNull();
    });

    test('the client reads why, except when they asked or the text is gone', () => {
        expect(moveReason({ reason_code: 'business_closed', reason_text: null })).toEqual({ kind: 'code', code: 'business_closed' });
        expect(moveReason({ reason_code: 'other', reason_text: 'Ремонт' })).toEqual({ kind: 'text', text: 'Ремонт' });
        for (const reason_code of ['client_asked', 'other', null] as const) expect(moveReason({ reason_code, reason_text: null })).toBeNull();
    });

    test('the salon calls first when no message reaches the client or the visit is less than two hours away', () => {
        const now = new Date('2034-01-02T06:00:00Z');
        const far = { start_at: '2034-01-03T06:00:00Z', client_reachable: true };
        expect(bookingMoveNeedsCall(far, null, now)).toBe(false);
        expect(bookingMoveNeedsCall(far, '2034-01-02T08:00:00Z', now)).toBe(false);
        expect(bookingMoveNeedsCall(far, '2034-01-02T07:59:00Z', now)).toBe(true);
        expect(bookingMoveNeedsCall({ ...far, client_reachable: false }, null, now)).toBe(true);
    });

    test('only a channel worth telling is named', () => {
        expect((['client', 'cabinet', 'job', 'whatsapp', 'queue', 'shift', 'desk'] as const).map((via) => bookingEventVia({ via })))
            .toEqual([null, null, null, 'whatsapp', 'queue', 'shift', 'desk']);
    });
});
