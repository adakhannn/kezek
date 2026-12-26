import { LinkingOptions } from '@react-navigation/native';
import { Linking } from 'react-native';

import { initialNotificationUrl, subscribeToNotificationTaps } from '../lib/pushNotifications';
import { RootStackParamList } from './types';

/**
 * Конфигурация глубоких ссылок для навигации
 */
export const linking: LinkingOptions<RootStackParamList> = {
    // kezek.vercel.app: the links and QR codes given out before 27 December 2026.
    prefixes: ['kezek://', 'https://kelchi.kg', 'https://kezek.vercel.app'],
    // A tapped booking push ({ bookingId }) opens kezek://booking/<id>, like a link.
    async getInitialURL() {
        return (await Linking.getInitialURL()) ?? (await initialNotificationUrl());
    },
    subscribe(listener) {
        const links = Linking.addEventListener('url', ({ url }) => listener(url));
        const unsubscribeTaps = subscribeToNotificationTaps(listener);
        return () => {
            links.remove();
            unsubscribeTaps();
        };
    },
    config: {
        // A link opened at a cold start keeps the home screen under it, so Back stays in the app.
        initialRouteName: 'Main',
        screens: {
            Auth: {
                screens: {
                    SignIn: 'auth/sign-in',
                    Verify: 'auth/verify',
                    WhatsApp: 'auth/whatsapp',
                },
            },
            Main: {
                screens: {
                    Home: '',
                    Cabinet: {
                        screens: {
                            CabinetMain: 'cabinet',
                            Profile: 'cabinet/profile',
                        },
                    },
                    Dashboard: 'dashboard',
                    Staff: 'staff',
                },
            },
            Map: 'map',
            // «Избранное», the website's /cabinet/favorites (favorites CONTRACT §5A).
            Favorites: 'cabinet/favorites',
            // The same paths as the web app (MOB-05): /b/<slug> is a business's page, /b/<slug>/booking
            // its booking flow and /booking/<id> one booking, the link that notifications and the
            // cabinet share. The first two open signed out too (C1); a booking asks for the sign-in
            // on its own screen and shows the booking after it.
            Business: {
                path: 'b/:slug',
                parse: {
                    slug: (slug: string) => slug,
                },
            },
            Booking: {
                path: 'b/:slug/booking',
                parse: {
                    slug: (slug: string) => slug,
                },
            },
            BookingDetails: {
                path: 'booking/:id',
                // Links the app produced before MOB-05.
                alias: ['booking-detail/:id'],
                parse: {
                    id: (id: string) => id,
                },
            },
            // A tapped tariff reminder ({ type: 'billing', bizId }) opens the plan of that business; the
            // screen and its API check that the viewer manages it.
            ManageBilling: {
                path: 'billing/:bizId',
                parse: {
                    bizId: (bizId: string) => bizId,
                },
            },
            // The weekly owner digest push ({ type: 'weekly_digest', bizId }): «Итоги недели» of that business; the screen
            // and its API check that the viewer manages it.
            ManageWeeklyDigest: {
                path: 'weekly-digest/:bizId',
                parse: {
                    bizId: (bizId: string) => bizId,
                },
            },
            // A review request (push { type: 'review_request', token } or the /r/<token> link of an
            // e-mail or message): the anonymous review screen. kezek://review/<token> is the same.
            // Day-off pushes ({ type: 'day_off', event, bizId, staffId }, day-off CONTRACT §5): the master's
            // «Выходные» as the card the push names, or the manager's «Выходные команды» of that business.
            StaffDaysOff: {
                path: 'days-off/:staffId?',
                parse: {
                    staffId: (staffId: string) => staffId,
                },
            },
            // Schedule pushes to the owner ({ type: 'schedule', event: 'time_off_requested', bizId }, step 9): «График» of that
            // business, where the request waits; the screen and its API check that the viewer manages it.
            ManageSchedule: {
                path: 'manage-schedule/:bizId',
                parse: {
                    bizId: (bizId: string) => bizId,
                },
            },
            ManageDaysOff: {
                path: 'manage-days-off/:bizId',
                parse: {
                    bizId: (bizId: string) => bizId,
                },
            },
            // Supplies pushes ({ type: 'supplies', event, bizId, branchId, staffId? }, supplies CONTRACT §5): the
            // master's «Закупки» as the card the push names, or the manager's «Закупки» of that business and branch.
            StaffSupplies: {
                path: 'supplies/:staffId?',
                parse: {
                    staffId: (staffId: string) => staffId,
                },
            },
            // «Клиент ждёт ответа в чате» ({ type: 'client_chat', bizId, threadId }, docs/assistant/ASSISTANT.md §v7).
            ManageMessageThread: {
                path: 'manage-messages/:bizId/:threadId',
                parse: {
                    bizId: (bizId: string) => bizId,
                    threadId: (threadId: string) => threadId,
                },
            },
            ManageSupplies: {
                path: 'manage-supplies/:bizId',
                parse: {
                    bizId: (bizId: string) => bizId,
                    branch: (branch: string) => branch,
                },
            },
            ReviewRequest: {
                path: 'r/:token',
                alias: ['review/:token'],
                parse: {
                    token: (token: string) => token,
                },
            },
            // A return reminder (push { type: 'return_reminder', token, bookingId, bizId } or the /rr/<token> link of a
            // Telegram or WhatsApp message, return reminders CONTRACT §5B): the anonymous reminder page; ?stop=1 opens
            // «Больше не напоминать».
            ReturnReminder: {
                path: 'rr/:token',
                parse: {
                    token: (token: string) => token,
                    stop: (stop: string) => stop,
                },
            },
            // A client queued themself, or says «Я у мастера» against «не подошёл» (push { type: 'queue', event:
            // 'queue_joined' | 'queue_here', bookingId }): the master's or the salon's live queue (docs/WALK_IN_QUEUE.md §7).
            QueueLink: {
                path: 'queue/:bookingId',
                parse: {
                    bookingId: (bookingId: string) => bookingId,
                },
            },
            // The QR on the tablet of a salon (docs/RECEPTION_DESK.md): whoever has come opens the tablet from their own phone.
            DeskPhone: {
                path: 'q/:code',
                parse: {
                    code: (code: string) => code,
                },
            },
            // A client queue push (queue_next, queue_called, queue_closed) and links to the client's ticket.
            MyQueue: {
                path: 'my-queue/:entryId?',
                parse: {
                    entryId: (entryId: string) => entryId,
                },
            },
            Promotions: {
                path: 'b/:slug/promotions',
                parse: {
                    slug: (slug: string) => slug,
                },
            },
            BusinessApply: 'business/apply',
            RoleApply: 'business/role-apply',
            ShiftQuick: 'staff/shift-quick',
            Shifts: 'staff/shifts',
            StaffSchedule: 'staff/schedule',
            // OAuth callback URL handling (e.g. /auth/callback-mobile) is performed
            // by useRootNavigationSession.handleDeepLinkAuth as a side-effect flow,
            // not by direct screen route mapping.
        },
    },
};
