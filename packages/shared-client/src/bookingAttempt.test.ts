import { bookingAttemptOf } from './bookingAttempt';

const request = { biz_id: 'b', branch_id: 'f', service_id: 's', staff_id: 'm1', start_at: '2027-01-15T10:00:00+06:00' };

test('a chosen master is part of the attempt', () => {
    expect(bookingAttemptOf(request)).toEqual(request);
    expect(bookingAttemptOf({ ...request, any_staff: false })).toEqual({ ...request, any_staff: false });
});

test('the wish is not part of the attempt: typed or changed after a lost answer, it is the same visit', () => {
    expect(bookingAttemptOf({ ...request, client_note: 'Без разговоров' })).toEqual(request);
    expect(bookingAttemptOf({ ...request, any_staff: true, client_note: 'Без разговоров' })).toEqual(bookingAttemptOf({ ...request, any_staff: true }));
});

test('«Любой мастер»: the same time is the same attempt, whoever the list names', () => {
    const first = bookingAttemptOf({ ...request, any_staff: true });
    expect(first).not.toHaveProperty('staff_id');
    expect(first).toEqual(bookingAttemptOf({ ...request, staff_id: 'm2', any_staff: true }));
    // Another time is another attempt.
    expect(first).not.toEqual(bookingAttemptOf({ ...request, any_staff: true, start_at: '2027-01-15T11:00:00+06:00' }));
});
