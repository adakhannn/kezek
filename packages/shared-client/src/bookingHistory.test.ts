import { bookingEventReason, bookingEventVia } from './bookingHistory';

const event = { kind: 'cancelled', actor_role: 'manager', via: 'cabinet', reason_code: null, reason_text: null } as const;

describe('booking history lines', () => {
    test('a cancellation by the business always says the reason or that it was not stated', () => {
        expect(bookingEventReason({ ...event, reason_code: 'mistake' })).toEqual({ kind: 'code', code: 'mistake' });
        expect(bookingEventReason({ ...event, reason_code: 'other', reason_text: 'Отключили воду' })).toEqual({ kind: 'text', text: 'Отключили воду' });
        expect(bookingEventReason({ ...event, reason_code: 'other' })).toEqual({ kind: 'not_stated' });
        expect(bookingEventReason(event)).toEqual({ kind: 'not_stated' });
    });

    test('nobody is asked for a reason where none is given', () => {
        expect(bookingEventReason({ ...event, actor_role: 'client', via: 'client' })).toBeNull();
        expect(bookingEventReason({ ...event, actor_role: 'system', via: 'job' })).toBeNull();
        expect(bookingEventReason({ ...event, via: 'queue' })).toBeNull();
        expect(bookingEventReason({ ...event, kind: 'no_show' })).toBeNull();
    });

    test('only a channel worth telling is named', () => {
        expect((['client', 'cabinet', 'job', 'whatsapp', 'queue', 'shift'] as const).map((via) => bookingEventVia({ via })))
            .toEqual([null, null, null, 'whatsapp', 'queue', 'shift']);
    });
});
