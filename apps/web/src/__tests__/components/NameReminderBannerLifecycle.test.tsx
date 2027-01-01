/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { NameReminderBanner } from '@/app/_components/NameReminderBanner';

let mockPathname = '/catalog';
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }));
// The server decides whether the reminder is due (ReminderBanners); the banner never queries the
// profile and opens no realtime channel. Any use of the browser client fails the test.
jest.mock('@/lib/supabaseClient', () => ({
    get supabase() { throw new Error('NameReminderBanner must not use the Supabase client'); },
}));

beforeEach(() => { mockPathname = '/catalog'; });

test.each(['/cabinet', '/cabinet/profile', '/q/K7M4P9X4QA', '/business/apply', '/staff', '/staff/finance'])('stays hidden on %s, where the name is filled in or comes from the card', (path) => {
    mockPathname = path;
    render(<NameReminderBanner />);
    expect(screen.queryByText('Указать имя')).toBeNull();
});

test('shows on other pages, hides when dismissed and shows again on the next page', () => {
    const { rerender } = render(<NameReminderBanner />);
    expect(screen.getByRole('link', { name: 'Указать имя' }).getAttribute('href')).toBe('/cabinet/profile');

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(screen.queryByText('Указать имя')).toBeNull();

    mockPathname = '/catalog/another';
    rerender(<NameReminderBanner />);
    expect(screen.getByText('Указать имя')).toBeTruthy();

    mockPathname = '/cabinet/profile';
    rerender(<NameReminderBanner />);
    expect(screen.queryByText('Указать имя')).toBeNull();
});
