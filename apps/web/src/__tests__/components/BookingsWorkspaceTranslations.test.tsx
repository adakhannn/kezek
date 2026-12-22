/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import AdminBookingsView from '@/app/dashboard/bookings/view';
import { BookingFilters } from '@/app/dashboard/bookings/components/BookingFilters';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { bookingsRu } from '@/app/_components/i18n/dictionaries/bookings.ru';
import { bookingsKy } from '@/app/_components/i18n/dictionaries/bookings.ky';
import { bookingsEn } from '@/app/_components/i18n/dictionaries/bookings.en';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({useLanguage: jest.fn()}));
jest.mock('@/app/dashboard/bookings/components/BookingsViewSections', () => ({BookingsViewTabs: () => null, CalendarDaySection: () => null}));
jest.mock('@/app/dashboard/bookings/components/DashboardBookingsListSection', () => ({DashboardBookingsListSection: () => null}));
jest.mock('@/app/dashboard/bookings/components/QuickDesk', () => ({QuickDesk: () => null}));

test.each([['ru', bookingsRu], ['ky', bookingsKy], ['en', bookingsEn]] as const)(
    'shows the workspace in plain words, without QuickDesk, mode badges or IDs, in %s (audit U6)', (locale, dictionary) => {
        jest.mocked(useLanguage).mockReturnValue({locale, t: (key: string, fallback?: string) =>
            (dictionary as Record<string, string>)[key] ?? fallback ?? key,
        } as ReturnType<typeof useLanguage>);
        render(<AdminBookingsView bizId="biz" services={[]} staff={[]} branches={[]} />);
        expect(screen.getByText(dictionary['bookings.workspace.tab.calendarDesc'])).toBeTruthy();
        expect(document.body.textContent).not.toContain('QuickDesk');
        // «Новая запись» opens the form as its own page and «К записям» leads back.
        fireEvent.click(screen.getByRole('button', { name: dictionary['bookings.new'] }));
        expect(screen.getByRole('heading', { name: dictionary['bookings.new'] })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: dictionary['bookings.new.back'] }));
        expect(screen.getByRole('heading', { name: dictionary['bookings.title'] })).toBeTruthy();
        expect(dictionary['bookings.desk.primaryActionDesc']).not.toContain('action bar');
        if (locale !== 'en') {
            expect(screen.queryByText('Today')).toBeNull();
            expect(screen.queryByText('History')).toBeNull();
            expect(dictionary['bookings.desk.clientNone.hint']).not.toBe('Walk-in');
        }
    },
);

test.each([['ru', bookingsRu], ['ky', bookingsKy], ['en', bookingsEn]] as const)(
    'localizes history filters and no-show status in %s', (locale, dictionary) => {
        jest.mocked(useLanguage).mockReturnValue({locale, t: (key: string, fallback?: string) =>
            (dictionary as Record<string, string>)[key] ?? fallback ?? key,
        } as ReturnType<typeof useLanguage>);
        render(<BookingFilters statusFilter="all" branchFilter="all" searchQuery="test"
            branches={[]} onStatusChange={jest.fn()} onBranchChange={jest.fn()} onSearchChange={jest.fn()}
            onRefresh={jest.fn()} isLoading={false} timezone="Asia/Bishkek" visibleCount={1} totalCount={2} />);
        expect(screen.getByLabelText(dictionary['bookings.filters.search'])).toBeTruthy();
        expect(screen.getByRole('button', { name: dictionary['bookings.list.refresh'] })).toBeTruthy();
        expect(dictionary['bookings.presets.holdConfirmed']).not.toMatch(/hold/);
        expect(screen.getByRole('option', {name: dictionary['bookings.status.noShow']})).toBeTruthy();
        if (locale !== 'ru') {
            expect(screen.queryByText('Все активные')).toBeNull();
        }
    },
);
