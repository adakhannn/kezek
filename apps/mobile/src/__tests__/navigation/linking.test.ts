import appJson from '../../../app.json';
import { linking } from '../../navigation/linking';

describe('linking config', () => {
    test('maps nested cabinet profile route', () => {
        const config = linking.config?.screens as Record<string, any>;
        expect(config.Main.screens.Cabinet.screens.CabinetMain).toBe('cabinet');
        expect(config.Main.screens.Cabinet.screens.Profile).toBe('cabinet/profile');
    });

    test('web booking links open the booking, business links open the business (MOB-05)', () => {
        const config = linking.config?.screens as Record<string, any>;
        // The web serves one booking at /booking/<id> and a business at /b/<slug>.
        expect(config.BookingDetails.path).toBe('booking/:id');
        expect(config.BookingDetails.alias).toEqual(['booking-detail/:id']);
        // /b/<slug> is the business page (C2) and /b/<slug>/booking its booking flow, as on the web.
        expect(config.Business.path).toBe('b/:slug');
        expect(config.Booking.path).toBe('b/:slug/booking');
        expect(linking.config?.initialRouteName).toBe('Main');
        expect(config.BookingDetails.parse.id('7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f')).toBe('7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f');
        expect(linking.prefixes).toEqual(['kezek://', 'https://kezek.vercel.app']);
    });

    test('the verified Android App Link claims only the web paths the app opens itself (R25-16)', () => {
        const https = appJson.expo.android.intentFilters
            .flatMap((filter) => filter.data)
            .filter((data) => 'scheme' in data && data.scheme === 'https');
        expect(https).toEqual([
            { scheme: 'https', host: 'kezek.vercel.app', pathPrefix: '/b/' },
            { scheme: 'https', host: 'kezek.vercel.app', pathPrefix: '/booking/' },
            // A review request link (docs/REVIEW_REQUESTS.md) opens the review screen.
            { scheme: 'https', host: 'kezek.vercel.app', pathPrefix: '/r/' },
            // A return reminder link (return reminders CONTRACT §5B) opens the reminder screen.
            { scheme: 'https', host: 'kezek.vercel.app', pathPrefix: '/rr/' },
            // The QR of the tablet in a salon (docs/RECEPTION_DESK.md) opens the phone's side of the reception.
            { scheme: 'https', host: 'kezek.vercel.app', pathPrefix: '/q/' },
        ]);
        // The web cabinet handoff, magic link and password reset stay in the browser.
        const config = linking.config?.screens as Record<string, any>;
        expect(config.Business.path.startsWith('b/')).toBe(true);
        expect(config.Booking.path.startsWith('b/')).toBe(true);
        expect(config.BookingDetails.path.startsWith('booking/')).toBe(true);
        expect(config.ReviewRequest.path.startsWith('r/')).toBe(true);
        expect(config.ReturnReminder.path.startsWith('rr/')).toBe(true);
        expect(config.DeskPhone.path.startsWith('q/')).toBe(true);
    });
});

describe('links resolve to the public screens (C1)', () => {
    const { getStateFromPath } = jest.requireActual('@react-navigation/native') as typeof import('@react-navigation/native');
    const routesOf = (path: string) => {
        const state = getStateFromPath(path, linking.config as never);
        return state?.routes.map((route) => ({ name: route.name, params: route.params }));
    };

    test('a client queue push opens «Моя очередь», with or without the ticket id', () => {
        expect(routesOf('my-queue/0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b')?.[1]).toEqual({ name: 'MyQueue', params: { entryId: '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b' } });
        expect(routesOf('my-queue')?.[1]?.name).toBe('MyQueue');
        // The staff link of queue_joined is unchanged.
        expect(routesOf('queue/abc')?.[1]).toEqual({ name: 'QueueLink', params: { bookingId: 'abc' } });
    });

    test('the QR of the tablet opens the phone side of the reception, over the home screen', () => {
        expect(routesOf('q/AB2CD3EF4G')).toEqual([{ name: 'Main', params: undefined }, { name: 'DeskPhone', params: { code: 'AB2CD3EF4G' } }]);
    });

    test('day-off links open «Выходные» of a master and «Выходные команды» of a manager (day-off CONTRACT §5)', () => {
        const id = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
        expect(routesOf(`days-off/${id}`)).toEqual([
            { name: 'Main', params: undefined },
            { name: 'StaffDaysOff', params: { staffId: id } },
        ]);
        expect(routesOf('days-off')?.[1]?.name).toBe('StaffDaysOff');
        expect(routesOf(`manage-days-off/${id}`)?.[1]).toEqual({ name: 'ManageDaysOff', params: { bizId: id } });
    });

    test('a request for time off opens «График» of the business (schedule step 9)', () => {
        const id = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
        expect(routesOf(`manage-schedule/${id}`)?.[1]).toEqual({ name: 'ManageSchedule', params: { bizId: id } });
        expect(routesOf('staff/schedule')?.[1]?.name).toBe('StaffSchedule');
    });

    test('a business, its booking flow and a booking keep the home screen under them', () => {
        expect(routesOf('b/salon')).toEqual([
            { name: 'Main', params: undefined },
            { name: 'Business', params: { slug: 'salon' } },
        ]);
        expect(routesOf('b/salon/booking')?.[1]).toEqual({ name: 'Booking', params: { slug: 'salon' } });
        expect(routesOf('booking/abc')?.[1]).toEqual({ name: 'BookingDetails', params: { id: 'abc' } });
    });

    test('a review request link and a «Записаться снова» link of the website', () => {
        const token = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_9';
        expect(routesOf(`r/${token}`)?.[1]).toEqual({ name: 'ReviewRequest', params: { token } });
        expect(routesOf(`review/${token}`)?.[1]).toEqual({ name: 'ReviewRequest', params: { token } });
        expect(routesOf('b/salon/booking?step=5&branch=br&staff=st&service=s1&service=s2&rebook=1')?.[1]).toEqual({
            name: 'Booking',
            params: { slug: 'salon', step: '5', branch: 'br', staff: 'st', service: ['s1', 's2'], rebook: '1' },
        });
    });
});

describe('a tapped booking push opens the booking', () => {
    const Notifications = jest.requireMock('expo-notifications') as {
        getLastNotificationResponseAsync: jest.Mock; addNotificationResponseReceivedListener: jest.Mock;
    };
    const { Linking } = jest.requireActual('react-native') as typeof import('react-native');
    const BOOKING_ID = '7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f';
    const tap = { notification: { request: { content: { data: { bookingId: BOOKING_ID, type: 'reminder_2h' } } } } };

    test('a link wins at a cold start; otherwise the notification that opened the app', async () => {
        const initial = jest.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce('kezek://b/salon');
        await expect(linking.getInitialURL!()).resolves.toBe('kezek://b/salon');
        initial.mockResolvedValueOnce(null);
        Notifications.getLastNotificationResponseAsync.mockResolvedValueOnce(tap);
        await expect(linking.getInitialURL!()).resolves.toBe(`kezek://booking/${BOOKING_ID}`);
        initial.mockRestore();
    });

    test('a tap while the app runs reaches the navigation listener', () => {
        let onTap: (response: unknown) => void = () => undefined;
        const remove = jest.fn();
        Notifications.addNotificationResponseReceivedListener.mockImplementationOnce((callback: typeof onTap) => { onTap = callback; return { remove }; });
        const listener = jest.fn();
        const unsubscribe = linking.subscribe!(listener) as () => void;
        onTap(tap);
        expect(listener).toHaveBeenCalledWith(`kezek://booking/${BOOKING_ID}`);
        unsubscribe();
        expect(remove).toHaveBeenCalled();
    });
});
