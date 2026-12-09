/**
 * «Закупки» push routing and deep links (supplies CONTRACT §5): every push event opens the master's or the
 * manager's screen, on the branch the push names; a supplies push that arrives in the foreground refreshes.
 */
import * as Notifications from 'expo-notifications';
import { SUPPLY_PUSH_EVENTS } from '@shared-client/supplies';

import { bookingUrlFromNotification, subscribeToSupplyPushes } from '../../lib/pushNotifications';
import { linking } from '../../navigation/linking';

const BIZ = '7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f';
const BRANCH = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const STAFF = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';

const response = (data: unknown) => ({ notification: { request: { content: { data } } } }) as never;
const push = (event: string, extra: Record<string, unknown> = {}) => response({ type: 'supplies', event, bizId: BIZ, branchId: BRANCH, ...extra });

const { getStateFromPath } = jest.requireActual('@react-navigation/native') as typeof import('@react-navigation/native');
const routesOf = (url: string) => {
    const path = url.replace('kezek://', '');
    const state = getStateFromPath(path, linking.config as never);
    return state?.routes.map((route) => ({ name: route.name, params: route.params }));
};

describe('supplies pushes', () => {
    test('a master event opens «Закупки» of the named card; manager events open the business on the branch', () => {
        expect(bookingUrlFromNotification(push('reminder_staff', { staffId: STAFF }))).toBe(`kezek://supplies/${STAFF}`);
        for (const event of ['items_out', 'reminder_managers', 'overdue']) {
            expect(bookingUrlFromNotification(push(event))).toBe(`kezek://manage-supplies/${BIZ}?branch=${BRANCH}`);
        }
        // A newer event lands on the same screens; ids are never copied into a path unchecked.
        expect(bookingUrlFromNotification(push('something_new', { staffId: STAFF }))).toBe(`kezek://supplies/${STAFF}`);
        expect(bookingUrlFromNotification(push('items_out', { branchId: '../x' }))).toBe(`kezek://manage-supplies/${BIZ}`);
        expect(bookingUrlFromNotification(push('reminder_staff', { staffId: '../cabinet' }))).toBe(`kezek://manage-supplies/${BIZ}?branch=${BRANCH}`);
        expect(bookingUrlFromNotification(response({ type: 'supplies', event: 'overdue', bizId: 'x/../y' }))).toBeNull();
        expect(bookingUrlFromNotification(push('items_out', { bookingId: BIZ }))).toBe(`kezek://manage-supplies/${BIZ}?branch=${BRANCH}`);
    });

    test('the link of every push event resolves to its screen with the card or the business and branch', () => {
        for (const event of SUPPLY_PUSH_EVENTS) {
            const masterUrl = bookingUrlFromNotification(push(event, { staffId: STAFF }));
            expect(routesOf(masterUrl as string)).toEqual([
                { name: 'Main', params: undefined },
                { name: 'StaffSupplies', params: { staffId: STAFF } },
            ]);
            const managerUrl = bookingUrlFromNotification(push(event));
            expect(routesOf(managerUrl as string)?.[1]).toEqual({ name: 'ManageSupplies', params: { bizId: BIZ, branch: BRANCH } });
        }
        expect(routesOf('supplies')?.[1]?.name).toBe('StaffSupplies');
        expect(routesOf(`manage-supplies/${BIZ}`)?.[1]).toEqual({ name: 'ManageSupplies', params: { bizId: BIZ } });
    });

    test('a supplies push in the foreground refreshes the screens; other pushes do not', () => {
        let received: ((notification: unknown) => void) | undefined;
        const remove = jest.fn();
        jest.mocked(Notifications.addNotificationReceivedListener).mockImplementationOnce(((callback: (notification: unknown) => void) => {
            received = callback;
            return { remove };
        }) as never);
        const listener = jest.fn();
        const unsubscribe = subscribeToSupplyPushes(listener);
        received?.({ request: { content: { data: { type: 'day_off' } } } });
        expect(listener).not.toHaveBeenCalled();
        received?.({ request: { content: { data: { type: 'supplies', event: 'items_out' } } } });
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        expect(remove).toHaveBeenCalled();
    });
});
