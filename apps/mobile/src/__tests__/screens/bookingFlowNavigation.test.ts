import {
    bookingStepPosition,
    leaveBookingFlow,
    routesAfterBooking,
    routesAfterBookingDone,
    showBookingDetailsAfterBooking,
    showBookingDone,
} from '../../screens/booking/bookingFlowNavigation';

// The real CommonActions (jest.setup replaces the navigation package with hooks only).
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));

const FLOW_FROM_SALON = [
    { key: 'main', name: 'Main' },
    { key: 'biz', name: 'Business', params: { slug: 'low-fade' } },
    { key: 'b0', name: 'Booking', params: { slug: 'low-fade' } },
    { key: 'b2', name: 'BookingStep2Service' },
    { key: 'b3', name: 'BookingStep3Staff' },
    { key: 'b5', name: 'BookingStep5Time' },
    { key: 'b6', name: 'BookingStep6Confirm' },
];

describe('the stack after a booking (QA 2 Dec: Back from the details showed an empty step 6)', () => {
    test('the wizard leaves the stack; Back from the details returns to the business page', () => {
        expect(routesAfterBooking(FLOW_FROM_SALON, 'bk-1')).toEqual({
            routes: [
                { key: 'main', name: 'Main' },
                { key: 'biz', name: 'Business', params: { slug: 'low-fade' } },
                { name: 'BookingDetails', params: { id: 'bk-1' } },
            ],
            index: 2,
        });
    });

    test('a booking started from home returns home; a stack of only the wizard falls back to Main', () => {
        expect(routesAfterBooking([{ name: 'Main' }, { name: 'BookingStep1Branch' }, { name: 'BookingStep6Confirm' }], 'bk-2').routes)
            .toEqual([{ name: 'Main' }, { name: 'BookingDetails', params: { id: 'bk-2' } }]);
        expect(routesAfterBooking([{ name: 'Booking' }, { name: 'Auth' }, { name: 'BookingStep6Confirm' }], 'bk-3').routes)
            .toEqual([{ name: 'Main' }, { name: 'BookingDetails', params: { id: 'bk-3' } }]);
    });

    test('the dispatched action is a reset of the root stack to those routes', () => {
        const state = {
            key: 'root', index: 2, routeNames: [], type: 'stack', stale: false as const,
            routes: [{ key: 'main', name: 'Main' }, { key: 'b0', name: 'Booking' }, { key: 'b6', name: 'BookingStep6Confirm' }],
        };
        const action = showBookingDetailsAfterBooking('bk-4')(state as never);
        expect(action.type).toBe('RESET');
        expect(action.payload).toEqual(expect.objectContaining({
            index: 1,
            routes: [{ key: 'main', name: 'Main' }, { name: 'BookingDetails', params: { id: 'bk-4' } }],
        }));
    });
});

describe('«Вы записаны» and «×» (client design §4.4)', () => {
    const done = { id: 'bk-5', when: 'Пн, 7 декабря • 15:00–16:00', salon: 'Low Fade', master: 'Айбек' };

    test('«Вы записаны» stands where the flow was, over the salon page', () => {
        expect(routesAfterBookingDone(FLOW_FROM_SALON, done)).toEqual({
            routes: [
                { key: 'main', name: 'Main' },
                { key: 'biz', name: 'Business', params: { slug: 'low-fade' } },
                { name: 'BookingDone', params: done },
            ],
            index: 2,
        });
        const action = showBookingDone(done)({ key: 'root', index: 6, routeNames: [], type: 'stack', stale: false, routes: FLOW_FROM_SALON } as never);
        expect(action.type).toBe('RESET');
    });

    test('«Выйти» returns to where the flow started, not always Home', () => {
        const action = leaveBookingFlow()({ key: 'root', index: 6, routeNames: [], type: 'stack', stale: false, routes: FLOW_FROM_SALON } as never);
        expect(action.payload).toEqual(expect.objectContaining({
            index: 1,
            routes: [{ key: 'main', name: 'Main' }, { key: 'biz', name: 'Business', params: { slug: 'low-fade' } }],
        }));
        const fromNothing = leaveBookingFlow()({ key: 'root', index: 0, routeNames: [], type: 'stack', stale: false, routes: [{ key: 'b0', name: 'Booking' }] } as never);
        expect(fromNothing.payload).toEqual(expect.objectContaining({ index: 0, routes: [{ name: 'Main' }] }));
    });

    test('the progress counts five steps, four when the salon has one branch', () => {
        expect(bookingStepPosition('branch', false)).toEqual({ current: 1, total: 5 });
        expect(bookingStepPosition('time', false)).toEqual({ current: 4, total: 5 });
        expect(bookingStepPosition('service', true)).toEqual({ current: 1, total: 4 });
        expect(bookingStepPosition('review', true)).toEqual({ current: 4, total: 4 });
    });
});
