/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { TelegramReminderBanner } from '@/app/_components/TelegramReminderBanner';

const mockPush = jest.fn();
let mockPathname = '/cabinet';
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }), usePathname: () => mockPathname }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string) => ru[key] ?? key }) };
});
// The server decides whether the reminder is due (ReminderBanners); the banner never queries.
jest.mock('@/lib/supabaseClient', () => ({
    get supabase() { throw new Error('TelegramReminderBanner must not use the Supabase client'); },
}));

const KEY = 'kezek:telegram-reminder:snoozed-until:user-1';

beforeEach(() => {
    mockPathname = '/cabinet';
    window.localStorage.clear();
    mockPush.mockClear();
});

test('shows the reminder for an account that has not snoozed it and links to the Telegram section', () => {
    render(<TelegramReminderBanner userId="user-1" />);
    expect(screen.getByText('Не пропускайте изменения записи')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Подключить Telegram' }));
    expect(mockPush).toHaveBeenCalledWith('/cabinet/profile#telegram-connection');
});

test('"remind later" hides it and snoozes it for this account only', () => {
    const before = Date.now();
    const { unmount } = render(<TelegramReminderBanner userId="user-1" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Напомнить позже' })[0]);
    expect(screen.queryByText('Не пропускайте изменения записи')).toBeNull();
    expect(Number(window.localStorage.getItem(KEY))).toBeGreaterThan(before + 6 * 24 * 60 * 60 * 1000);
    unmount();

    render(<TelegramReminderBanner userId="user-1" />);
    expect(screen.queryByText('Не пропускайте изменения записи')).toBeNull();
    render(<TelegramReminderBanner userId="user-2" />);
    expect(screen.getByText('Не пропускайте изменения записи')).toBeTruthy();
});

test('a master is told about new bookings, not about changes of their own', () => {
    mockPathname = '/staff';
    render(<TelegramReminderBanner userId="user-1" />);
    expect(screen.getByText('Новые записи в Telegram')).toBeTruthy();
    expect(screen.queryByText('Не пропускайте изменения записи')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Подключить Telegram' }));
    expect(mockPush).toHaveBeenCalledWith('/cabinet/profile#telegram-connection');
});

test('an expired snooze shows the reminder again', () => {
    window.localStorage.setItem(KEY, String(Date.now() - 1));
    render(<TelegramReminderBanner userId="user-1" />);
    expect(screen.getByText('Не пропускайте изменения записи')).toBeTruthy();
});

test('shows only on the cabinet and on booking details, not on the catalog or the salon page', () => {
    for (const path of ['/', '/b/salon', '/b/salon/booking', '/dashboard']) {
        mockPathname = path;
        const { unmount } = render(<TelegramReminderBanner userId="user-1" />);
        expect(screen.queryByText('Не пропускайте изменения записи')).toBeNull();
        unmount();
    }
    for (const path of ['/cabinet', '/cabinet/bookings', '/booking/abc']) {
        mockPathname = path;
        const { unmount } = render(<TelegramReminderBanner userId="user-1" />);
        expect(screen.getByText('Не пропускайте изменения записи')).toBeTruthy();
        unmount();
    }
});
