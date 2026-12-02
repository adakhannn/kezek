import { routesAfterBooking, showBookingDetailsAfterBooking } from '../../screens/booking/bookingFlowNavigation';

// The real CommonActions (jest.setup replaces the navigation package with hooks only).
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));

describe('the stack after a booking (QA 2 Dec: Back from the details showed an empty step 6)', () => {
    test('the wizard leaves the stack; Back from the details returns to the business page', () => {
        const routes = [
            { key: 'main', name: 'Main' },
            { key: 'biz', name: 'Business', params: { slug: 'low-fade' } },
            { key: 'b0', name: 'Booking', params: { slug: 'low-fade' } },
            { key: 'b2', name: 'BookingStep2Service' },
            { key: 'b3', name: 'BookingStep3Staff' },
            { key: 'b4', name: 'BookingStep4Date' },
            { key: 'b5', name: 'BookingStep5Time' },
            { key: 'b6', name: 'BookingStep6Confirm' },
        ];
        expect(routesAfterBooking(routes, 'bk-1')).toEqual({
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
