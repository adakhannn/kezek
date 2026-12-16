import { buildCancelReason, cancelledBy, isCancelReasonCode } from '../cancellation';

describe('cancellation reason', () => {
    test('a listed reason is one tap: no text is sent, even a typed one', () => {
        expect(buildCancelReason(null)).toBeNull();
        expect(buildCancelReason('master_unavailable', 'left over from «other»')).toEqual({ reason_code: 'master_unavailable' });
    });

    test('«other» needs 5 to 200 characters of one line', () => {
        expect(buildCancelReason('other')).toBeNull();
        expect(buildCancelReason('other', '  1  2 ')).toBeNull();
        expect(buildCancelReason('other', '  Отключили\n воду ')).toEqual({ reason_code: 'other', reason_text: 'Отключили воду' });
        expect(buildCancelReason('other', 'я'.repeat(200))).not.toBeNull();
        expect(buildCancelReason('other', 'я'.repeat(201))).toBeNull();
    });

    test('a client learns the side that cancelled, not the person', () => {
        expect(['client', 'owner', 'manager', 'branch_admin', 'master', 'platform', 'system', null].map(cancelledBy))
            .toEqual(['client', 'business', 'business', 'business', 'business', 'business', 'system', 'system']);
        expect(isCancelReasonCode('ill')).toBe(false);
    });
});
