import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import * as fs from 'fs';
import * as path from 'path';
import { Platform } from 'react-native';

import { apiRequest } from '../../lib/api';
import {
    bookingUrlFromNotification,
    canOfferPush,
    disablePushNotifications,
    enablePushNotifications,
    initialNotificationUrl,
    PUSH_SIGN_OUT_TIMEOUT_MS,
    readPushEnabled,
    readPushRegistration,
    subscribeToNotificationTaps,
    subscribeToDayOffPushes,
    subscribeToQueuePushes,
    syncPushRegistration,
    unregisterPushTokenOnSignOut,
} from '../../lib/pushNotifications';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
let mockIsDevice = true;
jest.mock('expo-device', () => ({ get isDevice() { return mockIsDevice; }, deviceName: 'Unit test phone' }));

const TOKEN = 'ExponentPushToken[unit-test-install]';
const BOOKING_ID = '7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f';
const store = new Map<string, string>();
const permission = (granted: boolean, canAskAgain = true) => ({ granted, canAskAgain, status: granted ? 'granted' : 'undetermined' }) as never;
const calls = (method: string) => jest.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === method);

beforeEach(() => {
    store.clear();
    jest.mocked(apiRequest).mockReset().mockResolvedValue({ registered: true });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
    jest.mocked(Notifications.getPermissionsAsync).mockReset().mockResolvedValue(permission(false));
    jest.mocked(Notifications.requestPermissionsAsync).mockReset().mockResolvedValue(permission(true));
    jest.mocked(Notifications.getExpoPushTokenAsync).mockReset().mockResolvedValue({ type: 'expo', data: TOKEN });
    (Constants as unknown as { expoConfig: unknown }).expoConfig = { extra: { eas: { projectId: 'eas-project-id' } } };
});

afterEach(() => {
    jest.useRealTimers();
    (Platform as { OS: string }).OS = 'ios';
    mockIsDevice = true;
});

const simulate = (os: 'ios' | 'android', isDevice: boolean) => {
    (Platform as { OS: string }).OS = os;
    mockIsDevice = isDevice;
};

describe('emulators and simulators', () => {
    test('an iOS simulator is unsupported and never sees the permission dialog', async () => {
        simulate('ios', false);
        await expect(enablePushNotifications('user-1')).resolves.toBe('unsupported');
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
        expect(apiRequest).not.toHaveBeenCalled();
    });

    test('an Android emulator with Google Play gets its token, after the channel and the runtime permission', async () => {
        simulate('android', false);
        await expect(enablePushNotifications('user-1')).resolves.toBe('enabled');
        const channelOrder = jest.mocked(Notifications.setNotificationChannelAsync).mock.invocationCallOrder[0];
        expect(channelOrder).toBeLessThan(jest.mocked(Notifications.requestPermissionsAsync).mock.invocationCallOrder[0]);
        expect(JSON.parse(calls('POST')[0][1]!.body as string)).toEqual(expect.objectContaining({ token: TOKEN, platform: 'android' }));
    });

    test('an Android emulator without Google Play: a clear result, no crash, nothing registered', async () => {
        simulate('android', false);
        jest.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValueOnce(new Error('SERVICE_NOT_AVAILABLE'));
        await expect(enablePushNotifications('user-1')).resolves.toBe('tokenUnavailable');
        expect(apiRequest).not.toHaveBeenCalled();
        expect(await readPushRegistration()).toBeNull();
    });

    test('the POST_NOTIFICATIONS permission reaches the Android manifest and is not blocked', () => {
        const libManifest = fs.readFileSync(require.resolve('expo-notifications/android/src/main/AndroidManifest.xml'), 'utf8');
        expect(libManifest).toContain('android.permission.POST_NOTIFICATIONS');
        const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../app.json'), 'utf8')) as { expo: { android: { blockedPermissions?: string[] }; plugins: unknown[] } };
        expect(app.expo.android.blockedPermissions ?? []).not.toContain('android.permission.POST_NOTIFICATIONS');
        expect(app.expo.plugins.some(p => (Array.isArray(p) ? p[0] : p) === 'expo-notifications')).toBe(true);
    });
});

describe('the Profile switch', () => {
    test('on: asks for the permission once, gets the token with the EAS project id and registers it', async () => {
        await expect(enablePushNotifications('user-1')).resolves.toBe('enabled');
        expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'eas-project-id' });
        expect(calls('POST')).toEqual([['/api/mobile/push-tokens', expect.objectContaining({ method: 'POST' })]]);
        expect(JSON.parse(calls('POST')[0][1]!.body as string)).toEqual({ token: TOKEN, platform: 'ios', deviceName: 'Unit test phone' });
        expect(await readPushRegistration()).toEqual({ userId: 'user-1', token: TOKEN });
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        expect(await readPushEnabled('user-1')).toBe(true);
        expect(await readPushEnabled('user-2')).toBe(false);
    });

    test('on with the permission refused: nothing is registered', async () => {
        jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(false, false));
        await expect(enablePushNotifications('user-1')).resolves.toBe('denied');
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false));
        await expect(enablePushNotifications('user-1')).resolves.toBe('denied');
        expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(apiRequest).not.toHaveBeenCalled();
        expect(await readPushRegistration()).toBeNull();
    });

    test('on without an EAS project id is unsupported; a server error throws and leaves no record', async () => {
        (Constants as unknown as { expoConfig: unknown }).expoConfig = { extra: {} };
        await expect(enablePushNotifications('user-1')).resolves.toBe('unsupported');
        (Constants as unknown as { expoConfig: unknown }).expoConfig = { extra: { eas: { projectId: 'eas-project-id' } } };
        jest.mocked(apiRequest).mockRejectedValueOnce(new Error('HTTP 500'));
        await expect(enablePushNotifications('user-1')).rejects.toThrow('HTTP 500');
        expect(await readPushRegistration()).toBeNull();
    });

    test('off: removes the token on the server, forgets it and keeps the account from silent re-registration', async () => {
        await enablePushNotifications('user-1');
        await disablePushNotifications('user-1');
        expect(calls('DELETE')).toHaveLength(1);
        expect(JSON.parse(calls('DELETE')[0][1]!.body as string)).toEqual({ token: TOKEN });
        expect(await readPushRegistration()).toBeNull();
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        jest.mocked(apiRequest).mockClear();
        await syncPushRegistration('user-1');
        expect(apiRequest).not.toHaveBeenCalled();
        await syncPushRegistration('user-2');
        expect(calls('POST')).toHaveLength(1);
    });

    test('off fails when the server cannot remove the token, so the switch stays on', async () => {
        await enablePushNotifications('user-1');
        jest.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
        await expect(disablePushNotifications('user-1')).rejects.toThrow('offline');
        expect(await readPushRegistration()).toEqual({ userId: 'user-1', token: TOKEN });
    });
});

describe('the offer where notifications are needed («Вы записаны»)', () => {
    test('for whoever has none on this phone and can still say yes', async () => {
        await expect(canOfferPush('user-1')).resolves.toBe(true);
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
        // Allowed on the phone, not registered for this account.
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        await expect(canOfferPush('user-1')).resolves.toBe(true);
    });

    test('not for whoever has them, has switched them off here, said «no» for good, or cannot get any', async () => {
        await enablePushNotifications('user-1');
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        await expect(canOfferPush('user-1')).resolves.toBe(false);
        await disablePushNotifications('user-1');
        await expect(canOfferPush('user-1')).resolves.toBe(false);
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false));
        await expect(canOfferPush('user-2')).resolves.toBe(false);
        simulate('ios', false);
        await expect(canOfferPush('user-3')).resolves.toBe(false);
    });
});

describe('sign-in and sign-out', () => {
    test('sign-in never shows the permission dialog and registers only with a granted permission', async () => {
        await syncPushRegistration('user-1');
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
        expect(apiRequest).not.toHaveBeenCalled();
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        await syncPushRegistration('user-1');
        expect(calls('POST')).toHaveLength(1);
        expect(await readPushRegistration()).toEqual({ userId: 'user-1', token: TOKEN });
    });

    test('B-123: notifications forbidden in the settings of the phone take it off the server at the next start, and allowed again put it back', async () => {
        await enablePushNotifications('user-1');
        jest.mocked(apiRequest).mockClear();
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false));

        // The registration of another account on this phone is not this account's to remove.
        await syncPushRegistration('user-2');
        expect(apiRequest).not.toHaveBeenCalled();

        // Without the network it stays for the next start.
        jest.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
        await expect(syncPushRegistration('user-1')).resolves.toBeUndefined();
        expect(await readPushRegistration()).toEqual({ userId: 'user-1', token: TOKEN });

        await syncPushRegistration('user-1');
        expect(calls('DELETE').map(([, options]) => JSON.parse(options!.body as string))).toEqual([{ token: TOKEN }, { token: TOKEN }]);
        expect(await readPushRegistration()).toBeNull();
        await syncPushRegistration('user-1');
        expect(calls('DELETE')).toHaveLength(2);

        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        await syncPushRegistration('user-1');
        expect(calls('POST')).toHaveLength(1);
        expect(await readPushRegistration()).toEqual({ userId: 'user-1', token: TOKEN });
    });

    test('a registration failure at sign-in is logged, not thrown', async () => {
        jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
        jest.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
        await expect(syncPushRegistration('user-1')).resolves.toBeUndefined();
    });

    test('sign-out removes the registered token with a bounded wait and never throws', async () => {
        await unregisterPushTokenOnSignOut();
        expect(apiRequest).not.toHaveBeenCalled();
        await enablePushNotifications('user-1');
        jest.mocked(apiRequest).mockClear().mockRejectedValueOnce(new Error('offline'));
        await expect(unregisterPushTokenOnSignOut()).resolves.toBeUndefined();
        expect(calls('DELETE')[0][1]).toEqual(expect.objectContaining({ timeoutMs: PUSH_SIGN_OUT_TIMEOUT_MS }));

        jest.useFakeTimers();
        jest.mocked(apiRequest).mockImplementationOnce(() => new Promise(() => undefined));
        const pending = unregisterPushTokenOnSignOut();
        await jest.advanceTimersByTimeAsync(PUSH_SIGN_OUT_TIMEOUT_MS);
        await expect(pending).resolves.toBeUndefined();
    });
});

describe('a tapped notification opens the booking', () => {
    const response = (data: unknown) => ({ notification: { request: { content: { data } } } }) as never;

    test('bookingId becomes the booking link; anything else is ignored', () => {
        expect(bookingUrlFromNotification(response({ bookingId: BOOKING_ID, type: 'confirm' }))).toBe(`kezek://booking/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ bookingId: '../cabinet' }))).toBeNull();
        expect(bookingUrlFromNotification(response(null))).toBeNull();
        expect(bookingUrlFromNotification(null)).toBeNull();
    });

    test('a tariff reminder opens the plan of its business', () => {
        expect(bookingUrlFromNotification(response({ type: 'billing', bizId: BOOKING_ID, kind: 'renewal_due' }))).toBe(`kezek://billing/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ type: 'billing', bizId: 'x/../y' }))).toBeNull();
        expect(bookingUrlFromNotification(response({ type: 'other', bizId: BOOKING_ID }))).toBeNull();
    });

    test('a weekly digest push opens «Итоги недели» of its business; a malformed id opens nothing', () => {
        expect(bookingUrlFromNotification(response({ type: 'weekly_digest', bizId: BOOKING_ID }))).toBe(`kezek://weekly-digest/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ type: 'weekly_digest', bizId: '../cabinet' }))).toBeNull();
        expect(bookingUrlFromNotification(response({ type: 'weekly_digest', bizId: 42 }))).toBeNull();
        expect(bookingUrlFromNotification(response({ type: 'weekly_digest' }))).toBeNull();
    });

    test('a review request opens its review screen, not the booking; a malformed token opens nothing', () => {
        const token = 'A'.repeat(40) + '_-9';
        expect(bookingUrlFromNotification(response({ type: 'review_request', bookingId: BOOKING_ID, token }))).toBe(`kezek://r/${token}`);
        expect(bookingUrlFromNotification(response({ type: 'review_request', bookingId: BOOKING_ID, token: '../cabinet' }))).toBeNull();
        expect(bookingUrlFromNotification(response({ type: 'review_request', bookingId: BOOKING_ID }))).toBeNull();
    });

    test('a live queue push: queue_joined and queue_here open the queue link, the client events the ticket, bad ids nothing', () => {
        const ENTRY_ID = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
        const queue = (event: unknown, bookingId: unknown = BOOKING_ID, entryId: unknown = ENTRY_ID) => response({ type: 'queue', event, bookingId, entryId });
        expect(bookingUrlFromNotification(queue('queue_joined'))).toBe(`kezek://queue/${BOOKING_ID}`);
        // «Я у мастера» against «не подошёл» goes to the master and the owner, not back to the client.
        expect(bookingUrlFromNotification(queue('queue_here'))).toBe(`kezek://queue/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(queue('queue_called'))).toBe(`kezek://my-queue/${ENTRY_ID}`);
        expect(bookingUrlFromNotification(queue('queue_next'))).toBe(`kezek://my-queue/${ENTRY_ID}`);
        expect(bookingUrlFromNotification(queue('queue_closed'))).toBe(`kezek://my-queue/${ENTRY_ID}`);
        // A missing or bad entryId still opens «Моя очередь» (the active ticket), never a path from the payload.
        expect(bookingUrlFromNotification(queue('queue_called', BOOKING_ID, '../cabinet'))).toBe('kezek://my-queue');
        expect(bookingUrlFromNotification(queue('queue_next', BOOKING_ID, null))).toBe('kezek://my-queue');
        // A future event name still opens the booking; an old build without `event` too.
        expect(bookingUrlFromNotification(queue('queue_something_new'))).toBe(`kezek://booking/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(queue(undefined))).toBe(`kezek://booking/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(queue('queue_joined', '../cabinet'))).toBeNull();
        expect(bookingUrlFromNotification(queue('queue_called', null))).toBeNull();
        // Unknown types keep being ignored unless they carry a booking.
        expect(bookingUrlFromNotification(response({ type: 'something_else' }))).toBeNull();
    });

    test('a day-off push opens «Выходные» of the named card, or «Выходные команды» of the business (day-off CONTRACT §5)', () => {
        const STAFF_ID = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
        const dayOff = (event: string, extra: Record<string, unknown> = {}) => response({ type: 'day_off', event, bizId: BOOKING_ID, day: '2026-12-18', ...extra });
        for (const event of ['day_freed', 'assigned_by_manager', 'released_by_manager', 'frozen_week_changed']) {
            expect(bookingUrlFromNotification(dayOff(event, { staffId: STAFF_ID }))).toBe(`kezek://days-off/${STAFF_ID}`);
        }
        // To a manager (no staffId): the weekly summary and a frozen week change open the team board.
        expect(bookingUrlFromNotification(dayOff('weekly_summary'))).toBe(`kezek://manage-days-off/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(dayOff('frozen_week_changed'))).toBe(`kezek://manage-days-off/${BOOKING_ID}`);
        // A newer event lands on the same screens; ids are never copied into a path unchecked.
        expect(bookingUrlFromNotification(dayOff('something_new', { staffId: STAFF_ID }))).toBe(`kezek://days-off/${STAFF_ID}`);
        expect(bookingUrlFromNotification(dayOff('day_freed', { staffId: '../cabinet' }))).toBe(`kezek://manage-days-off/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ type: 'day_off', event: 'weekly_summary', bizId: 'x/../y' }))).toBeNull();
        // A booking id in a day-off push never turns it into a booking link.
        expect(bookingUrlFromNotification(dayOff('weekly_summary', { bookingId: BOOKING_ID }))).toBe(`kezek://manage-days-off/${BOOKING_ID}`);
    });

    test('a schedule push opens «Мой график» of the master, or «График» of the business for the owner (schedule step 9)', () => {
        const STAFF_ID = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
        const schedule = (event: string, extra: Record<string, unknown> = {}) => response({ type: 'schedule', event, bizId: BOOKING_ID, ...extra });
        for (const event of ['schedule_changed', 'time_off_request_approved', 'time_off_request_declined']) {
            expect(bookingUrlFromNotification(schedule(event, { staffId: STAFF_ID }))).toBe('kezek://staff/schedule');
        }
        expect(bookingUrlFromNotification(schedule('time_off_requested', { requestId: STAFF_ID }))).toBe(`kezek://manage-schedule/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(schedule('schedule_changed', { staffId: '../cabinet' }))).toBe(`kezek://manage-schedule/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ type: 'schedule', event: 'time_off_requested', bizId: 'x/../y' }))).toBeNull();
    });

    test('a day-off push that arrives while the app is open refreshes the day-off screens; other pushes do not', () => {
        let received: ((notification: unknown) => void) | undefined;
        const remove = jest.fn();
        jest.mocked(Notifications.addNotificationReceivedListener).mockImplementationOnce(((callback: (notification: unknown) => void) => {
            received = callback;
            return { remove };
        }) as never);
        const listener = jest.fn();
        const unsubscribe = subscribeToDayOffPushes(listener);
        received?.({ request: { content: { data: { type: 'queue' } } } });
        expect(listener).not.toHaveBeenCalled();
        received?.({ request: { content: { data: { type: 'day_off', event: 'day_freed' } } } });
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        expect(remove).toHaveBeenCalled();
    });

    test('a queue push that arrives while the app is open refreshes the ticket; other pushes do not', () => {
        const remove = jest.fn();
        let received: ((notification: unknown) => void) | undefined;
        jest.mocked(Notifications.addNotificationReceivedListener).mockImplementationOnce(((callback: (notification: unknown) => void) => {
            received = callback;
            return { remove };
        }) as never);
        const listener = jest.fn();
        const unsubscribe = subscribeToQueuePushes(listener);
        received?.({ request: { content: { data: { type: 'booking', bookingId: BOOKING_ID } } } });
        expect(listener).not.toHaveBeenCalled();
        received?.({ request: { content: { data: { type: 'queue', event: 'queue_next', bookingId: BOOKING_ID } } } });
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        expect(remove).toHaveBeenCalled();
    });

    test('cold start and running app', async () => {
        jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(response({ bookingId: BOOKING_ID }));
        await expect(initialNotificationUrl()).resolves.toBe(`kezek://booking/${BOOKING_ID}`);
        const listener = jest.fn();
        const remove = jest.fn();
        let onTap: (value: unknown) => void = () => undefined;
        jest.mocked(Notifications.addNotificationResponseReceivedListener).mockImplementationOnce(callback => {
            onTap = callback as never;
            return { remove } as never;
        });
        const unsubscribe = subscribeToNotificationTaps(listener);
        onTap(response({ bookingId: BOOKING_ID }));
        onTap(response({}));
        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith(`kezek://booking/${BOOKING_ID}`);
        unsubscribe();
        expect(remove).toHaveBeenCalled();
    });

    test('a handled notification is forgotten, so the next start does not open it again (audit M15)', async () => {
        const clear = jest.mocked(Notifications.clearLastNotificationResponse);
        clear.mockClear();
        {
            jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(response({ bookingId: BOOKING_ID }));
            await expect(initialNotificationUrl()).resolves.toBe(`kezek://booking/${BOOKING_ID}`);
            expect(clear).toHaveBeenCalledTimes(1);

            // Nothing opened the app: nothing to forget.
            jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(null);
            await expect(initialNotificationUrl()).resolves.toBeNull();
            expect(clear).toHaveBeenCalledTimes(1);

            let onTap: (value: unknown) => void = () => undefined;
            jest.mocked(Notifications.addNotificationResponseReceivedListener).mockImplementationOnce(callback => {
                onTap = callback as never;
                return { remove: jest.fn() } as never;
            });
            const unsubscribe = subscribeToNotificationTaps(jest.fn());
            onTap(response({ bookingId: BOOKING_ID }));
            expect(clear).toHaveBeenCalledTimes(2);
            unsubscribe();
        }
    });
});
