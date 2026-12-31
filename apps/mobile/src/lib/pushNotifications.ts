import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { isReturnReminderToken, RETURN_REMINDER_PUSH_TYPE } from '@shared-client/returnReminders';

import { apiRequest } from './api';
import { logWarn } from './log';

/**
 * Booking push notifications (confirmation, cancellation, reminders 24 h and 2 h before the visit).
 *
 * When the app asks for permission: only when the person presses a button that says so, never on its own: the Profile
 * switch "Push-уведомления", and «Включить уведомления» where they are needed («Моя очередь», «Вы записаны»;
 * hooks/useEnablePush.ts). The system dialog appears once per install on iOS, so it is shown when the person has just
 * asked for push and knows why, not on a cold start before they did anything. After that:
 * - a sign-in (or another account) on an install that already has the OS permission registers the
 *   token silently, unless that account turned the switch off on this install;
 * - the switch off, the sign-out button and a permission taken back in the settings of the phone (seen at the next start) remove the
 *   token on the server (DELETE, best effort);
 * - a session that ended without the button only drops the local record (no session to call with).
 *
 * The server keeps one row per token (POST /api/mobile/push-tokens), so registering the token for a
 * new account moves it away from the previous one. The token is never logged.
 */

const REGISTRATION_KEY = 'kezek.push.registration';
const optOutKey = (userId: string) => `kezek.push.off.${userId.replace(/[^A-Za-z0-9._-]/g, '')}`;
const ENDPOINT = '/api/mobile/push-tokens';
export const PUSH_SIGN_OUT_TIMEOUT_MS = 3000;
const ANDROID_CHANNEL_ID = 'default';

export type PushRegistration = { userId: string; token: string };
/**
 * - unsupported: no push here at all (iOS simulator, web, a build without the EAS project id);
 * - tokenUnavailable: the platform supports push but this device could not get a token (an Android
 *   emulator without Google Play services, Google services unreachable).
 */
export type EnablePushResult = 'enabled' | 'denied' | 'unsupported' | 'tokenUnavailable';

/**
 * Whether this device can receive push at all. The iOS simulator cannot; Android emulators with
 * Google Play services can, so on Android the token request itself decides.
 */
function pushCapableDevice(): boolean {
    if (Platform.OS === 'android') return true;
    return Platform.OS === 'ios' && Device.isDevice === true;
}

type RequestWithTimeout = RequestInit & { timeoutMs?: number };

export async function readPushRegistration(): Promise<PushRegistration | null> {
    try {
        const raw = await SecureStore.getItemAsync(REGISTRATION_KEY);
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<PushRegistration>;
        return typeof value.userId === 'string' && typeof value.token === 'string' ? { userId: value.userId, token: value.token } : null;
    } catch {
        return null;
    }
}

/** The local record only; the server row stays (used when the session ended without the button). */
export async function clearPushRegistrationRecord(): Promise<void> {
    await SecureStore.deleteItemAsync(REGISTRATION_KEY);
}

/** Whether the Profile switch is on: this install registered its token for this account. */
export async function isPushEnabledFor(userId: string): Promise<boolean> {
    return (await readPushRegistration())?.userId === userId;
}

/** Notifications arriving while the app is open are shown too. Called once at start. */
export function configureNotificationPresentation(): void {
    Notifications.setNotificationHandler({
        handleNotification: async () => ({
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: true,
            shouldSetBadge: false,
        }),
    });
}

function easProjectId(): string | undefined {
    const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
    return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

async function ensureAndroidChannel() {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Kelchi',
        importance: Notifications.AndroidImportance.HIGH,
    });
}

async function currentToken(): Promise<string | null> {
    const projectId = easProjectId();
    if (!projectId) return null;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return typeof data === 'string' && data ? data : null;
}

async function registerToken(userId: string, token: string): Promise<void> {
    await apiRequest(ENDPOINT, {
        method: 'POST',
        body: JSON.stringify({ token, platform: Platform.OS === 'ios' ? 'ios' : 'android', deviceName: Device.deviceName ?? null }),
    });
    await SecureStore.setItemAsync(REGISTRATION_KEY, JSON.stringify({ userId, token } satisfies PushRegistration));
}

/**
 * The person turned push on: asks for the OS permission if it was never answered, then
 * registers the token. Throws when the server could not save it (push stays off).
 */
export async function enablePushNotifications(userId: string): Promise<EnablePushResult> {
    if (!pushCapableDevice()) return 'unsupported';
    if (!easProjectId()) return 'unsupported';
    // The channel comes first: on Android 13+ requestPermissionsAsync shows the POST_NOTIFICATIONS
    // runtime dialog (the permission is declared by the expo-notifications manifest).
    await ensureAndroidChannel();
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return 'denied';
    let token: string | null;
    try {
        token = await currentToken();
    } catch (error) {
        logWarn('pushNotifications', 'Push token is unavailable on this device', { message: error instanceof Error ? error.message : String(error) });
        return 'tokenUnavailable';
    }
    if (!token) return 'tokenUnavailable';
    await registerToken(userId, token);
    await SecureStore.deleteItemAsync(optOutKey(userId));
    return 'enabled';
}

/**
 * The Profile switch turned off: removes the token on the server first, so a failure leaves the
 * switch on instead of pretending push stopped. The account's choice is remembered on this install.
 */
export async function disablePushNotifications(userId: string): Promise<void> {
    // Without a local record (cleared when an earlier session ended) the server may still hold
    // this install's token for the account: it is read again when the permission allows.
    const token = (await readPushRegistration())?.token ?? await tokenIfPermitted();
    if (token) await apiRequest(ENDPOINT, { method: 'DELETE', body: JSON.stringify({ token }) });
    await clearPushRegistrationRecord();
    await SecureStore.setItemAsync(optOutKey(userId), '1');
}

async function tokenIfPermitted(): Promise<string | null> {
    if (!pushCapableDevice()) return null;
    try {
        return (await Notifications.getPermissionsAsync()).granted ? await currentToken() : null;
    } catch {
        return null;
    }
}

/**
 * Whether to offer push to this account in passing: this phone can get it and has none yet, the account did not switch it off here, and
 * the phone has not been told «no» for good.
 */
export async function canOfferPush(userId: string): Promise<boolean> {
    if (!pushCapableDevice() || !easProjectId()) return false;
    try {
        if (await SecureStore.getItemAsync(optOutKey(userId))) return false;
        const permission = await Notifications.getPermissionsAsync();
        return permission.granted ? !(await isPushEnabledFor(userId)) : permission.canAskAgain;
    } catch {
        return false;
    }
}

/** The switch state: this install's token is registered for `userId` and the OS still allows push. */
export async function readPushEnabled(userId: string): Promise<boolean> {
    if (!(await isPushEnabledFor(userId))) return false;
    try {
        return (await Notifications.getPermissionsAsync()).granted;
    } catch {
        return false;
    }
}

/**
 * The session user became `userId` (sign-in, app start, another account). Never shows the
 * permission dialog: registers only with a permission already granted and no opt-out by this
 * account. Without the permission it takes this phone off the server: it shows nothing any more, and while the server
 * believes that the app reaches the person, it uses no other channel (Telegram, WhatsApp). The choice in the profile
 * is not touched, so a permission given back registers the phone again. Errors are logged; what failed is retried at the next start.
 */
export async function syncPushRegistration(userId: string): Promise<void> {
    try {
        if (!pushCapableDevice()) return;
        if (await SecureStore.getItemAsync(optOutKey(userId))) return;
        const permission = await Notifications.getPermissionsAsync();
        if (!permission.granted) {
            const registration = await readPushRegistration();
            if (registration?.userId !== userId) return;
            await apiRequest(ENDPOINT, { method: 'DELETE', body: JSON.stringify({ token: registration.token }) });
            await clearPushRegistrationRecord();
            return;
        }
        await ensureAndroidChannel();
        const token = await currentToken();
        if (token) await registerToken(userId, token);
    } catch (error) {
        logWarn('pushNotifications', 'Push registration on sign-in failed', { message: error instanceof Error ? error.message : String(error) });
    }
}

/**
 * The sign-out button, while the session still exists: removes this install's token on the server,
 * bounded by PUSH_SIGN_OUT_TIMEOUT_MS. Never throws; sign-out continues either way.
 */
export async function unregisterPushTokenOnSignOut(): Promise<void> {
    const registration = await readPushRegistration();
    if (!registration) return;
    const options: RequestWithTimeout = {
        method: 'DELETE',
        body: JSON.stringify({ token: registration.token }),
        timeoutMs: PUSH_SIGN_OUT_TIMEOUT_MS,
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            apiRequest(ENDPOINT, options),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Push unregister timed out')), PUSH_SIGN_OUT_TIMEOUT_MS); }),
        ]);
    } catch (error) {
        logWarn('pushNotifications', 'Push token removal on sign-out failed', { message: error instanceof Error ? error.message : String(error) });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The live queue events of the client's own ticket (docs/WALK_IN_QUEUE.md §7). */
const CLIENT_QUEUE_EVENTS = new Set(['queue_next', 'queue_called', 'queue_closed']);

/**
 * A day-off push ({ type: 'day_off', event, bizId, staffId?, day? }, day-off CONTRACT §5). staffId is the
 * recipient's own card for the master events (day_freed, assigned/released by the manager, a frozen week
 * change about them): «Выходные» as that card. Without it (weekly_summary, frozen_week_changed to another
 * manager) the business's «Выходные команды». The event itself is not needed for the route, so an event
 * of a newer server lands on the same screens.
 */
function dayOffUrl(bizId: string, staffId: unknown): string | null {
    if (typeof staffId === 'string' && UUID.test(staffId)) return `kezek://days-off/${staffId}`;
    return UUID.test(bizId) ? `kezek://manage-days-off/${bizId}` : null;
}

/**
 * A schedule push ({ type: 'schedule', event, bizId, staffId?, requestId? }, schedule step 9). staffId is the recipient's own card:
 * the owner changed his schedule, or answered his request for time off → «Мой график». Without it (time_off_requested, to the
 * owner) «График» of that business, where the requests wait under «Нужно решить».
 */
function scheduleUrl(bizId: string, staffId: unknown): string | null {
    if (typeof staffId === 'string' && UUID.test(staffId)) return 'kezek://staff/schedule';
    return UUID.test(bizId) ? `kezek://manage-schedule/${bizId}` : null;
}

/**
 * A supplies push ({ type: 'supplies', event, bizId, branchId, staffId? }, supplies CONTRACT §5). staffId is the
 * recipient's own card for the master events (reminder_staff): «Закупки» as that card. Without it (items_out,
 * reminder_managers, overdue) the manager's «Закупки» of that business, on the branch named. The event itself is
 * not needed for the route, so an event of a newer server lands on the same screens.
 */
function suppliesUrl(bizId: string, branchId: unknown, staffId: unknown): string | null {
    if (typeof staffId === 'string' && UUID.test(staffId)) return `kezek://supplies/${staffId}`;
    if (!UUID.test(bizId)) return null;
    return typeof branchId === 'string' && UUID.test(branchId)
        ? `kezek://manage-supplies/${bizId}?branch=${branchId}`
        : `kezek://manage-supplies/${bizId}`;
}

/**
 * The link of a tapped notification: a day-off push opens «Выходные» (day-off CONTRACT §5); a schedule push «Мой график» or «График»; a review request ({ type: 'review_request', bookingId, token })
 * opens its review screen, not the booking; a live queue push opens the queue (queue_joined, queue_here) or the client's ticket; a
 * booking push ({ bookingId, type }) opens the booking, a tariff
 * reminder ({ type: 'billing', bizId }) the «Тариф» screen of that business, the weekly owner digest
 * ({ type: 'weekly_digest', bizId }) «Итоги недели» of that business; anything else (a malformed id too), nothing.
 */
export function bookingUrlFromNotification(response: Notifications.NotificationResponse | null | undefined): string | null {
    const data = response?.notification?.request?.content?.data as { bookingId?: unknown; type?: unknown; bizId?: unknown; token?: unknown; event?: unknown; entryId?: unknown } | undefined;
    if (data?.type === 'review_request') {
        return typeof data.token === 'string' && REVIEW_TOKEN.test(data.token) ? `kezek://r/${data.token}` : null;
    }
    const bookingId = typeof data?.bookingId === 'string' ? data.bookingId : '';
    // A return reminder ({ type: 'return_reminder', token, bookingId, bizId }, return reminders CONTRACT §5B) opens its
    // page; without a usable token it falls back to the anchor visit, as older builds open it (its «Записаться снова»).
    if (data?.type === RETURN_REMINDER_PUSH_TYPE) {
        if (isReturnReminderToken(data.token)) return `kezek://rr/${data.token}`;
        return UUID.test(bookingId) ? `kezek://booking/${bookingId}` : null;
    }
    // The live queue ({ type: 'queue', event, bookingId, entryId }, docs/WALK_IN_QUEUE.md §7): a client queued
    // themself (queue_joined) or says «Я у мастера» against «не подошёл» (queue_here), both to the master and
    // managers, open the master's or the salon's queue; the client's own events (queue_next, queue_called,
    // queue_closed) open «Моя очередь» on that ticket. An event of a newer server opens the booking, as every
    // build did before the ticket screen.
    if (data?.type === 'queue') {
        if (!UUID.test(bookingId)) return null;
        if (data.event === 'queue_joined' || data.event === 'queue_here') return `kezek://queue/${bookingId}`;
        if (typeof data.event === 'string' && CLIENT_QUEUE_EVENTS.has(data.event)) {
            const entryId = typeof data.entryId === 'string' && UUID.test(data.entryId) ? data.entryId : null;
            return entryId ? `kezek://my-queue/${entryId}` : 'kezek://my-queue';
        }
        return `kezek://booking/${bookingId}`;
    }
    const bizId = typeof data?.bizId === 'string' ? data.bizId : '';
    if (data?.type === 'weekly_digest') return UUID.test(bizId) ? `kezek://weekly-digest/${bizId}` : null;
    if (data?.type === 'day_off') return dayOffUrl(bizId, (data as { staffId?: unknown }).staffId);
    if (data?.type === 'schedule') return scheduleUrl(bizId, (data as { staffId?: unknown }).staffId);
    if (data?.type === 'supplies') {
        const supplies = data as { branchId?: unknown; staffId?: unknown };
        return suppliesUrl(bizId, supplies.branchId, supplies.staffId);
    }
    // «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7): the team's conversation, and the client's chat on the business page.
    if (data?.type === 'client_chat') {
        const { threadId } = data as { threadId?: unknown };
        return UUID.test(bizId) && typeof threadId === 'string' && UUID.test(threadId) ? `kezek://manage-messages/${bizId}/${threadId}` : null;
    }
    if (data?.type === 'client_chat_reply') {
        const { slug } = data as { slug?: unknown };
        return typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/i.test(slug) ? `kezek://b/${slug}?chat=staff` : null;
    }
    if (UUID.test(bookingId)) return `kezek://booking/${bookingId}`;
    return data?.type === 'billing' && UUID.test(bizId) ? `kezek://billing/${bizId}` : null;
}

/**
 * Forgets the notification that was just handled (audit M15): otherwise the next start reads the
 * same response again and opens its screen a second time.
 */
function forgetHandledNotification(): void {
    try {
        if (typeof Notifications.clearLastNotificationResponse === 'function') {
            Notifications.clearLastNotificationResponse();
        } else if (typeof Notifications.clearLastNotificationResponseAsync === 'function') {
            void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        }
    } catch {
        // Only a repeated opening is at stake; never break the navigation for it.
    }
}

/** The notification that opened the app from a cold start, as a booking link. Handled once. */
export async function initialNotificationUrl(): Promise<string | null> {
    try {
        const response = await Notifications.getLastNotificationResponseAsync();
        if (response) forgetHandledNotification();
        return bookingUrlFromNotification(response);
    } catch {
        return null;
    }
}

/** Taps on notifications while the app runs, as booking links. Returns the unsubscribe function. */
export function subscribeToNotificationTaps(listener: (url: string) => void): () => void {
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
        forgetHandledNotification();
        const url = bookingUrlFromNotification(response);
        if (url) listener(url);
    });
    return () => subscription.remove();
}

/**
 * A live queue push that arrived while the app is open: the ticket screen reads the queue again at once
 * (docs/WALK_IN_QUEUE.md §8) instead of waiting for the next 15 s poll. Returns the unsubscribe function.
 */
export function subscribeToQueuePushes(listener: () => void): () => void {
    if (typeof Notifications.addNotificationReceivedListener !== 'function') return () => undefined;
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
        const data = notification?.request?.content?.data as { type?: unknown } | undefined;
        if (data?.type === 'queue') listener();
    });
    return () => subscription.remove();
}

/** A day-off push that arrived while the app is open: the day-off screens read their board again. */
export function subscribeToDayOffPushes(listener: () => void): () => void {
    if (typeof Notifications.addNotificationReceivedListener !== 'function') return () => undefined;
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
        const data = notification?.request?.content?.data as { type?: unknown } | undefined;
        if (data?.type === 'day_off') listener();
    });
    return () => subscription.remove();
}

/** A supplies push that arrived while the app is open: the «Закупки» screens read their list again. */
export function subscribeToSupplyPushes(listener: () => void): () => void {
    if (typeof Notifications.addNotificationReceivedListener !== 'function') return () => undefined;
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
        const data = notification?.request?.content?.data as { type?: unknown } | undefined;
        if (data?.type === 'supplies') listener();
    });
    return () => subscription.remove();
}
