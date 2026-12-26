/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import StaffPageClient from './StaffPageClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});
jest.mock('./StaffListClient', () => ({ __esModule: true, default: () => null }));
jest.mock('./FlashBanner', () => ({ __esModule: true, default: () => null }));

const applications = () => screen.queryByRole('link', { name: /[Зз]аявки/ });

test('the first thing to do is adding a master', () => {
    render(<StaffPageClient initialRows={[]} />);
    expect(screen.getByRole('link', { name: 'Добавить мастера' }).getAttribute('href')).toBe('/dashboard/staff/new');
    expect(screen.getByTestId('schedule-entry').getAttribute('href')).toBe('/dashboard/schedule');
    expect(screen.queryByTestId('reception-entry')).toBeNull();
});

test('applications that wait are above everything, decided ones stay a link away', () => {
    const { rerender } = render(<StaffPageClient initialRows={[]} staffApplications={{ pending: 2 }} />);
    expect(screen.getByText('Заявки сотрудников: 2')).toBeTruthy();
    expect(applications()?.textContent).toBe('Рассмотреть заявки');
    // Counted none, or not counted at all.
    for (const pending of [0, null]) {
        rerender(<StaffPageClient initialRows={[]} staffApplications={{ pending }} />);
        expect(applications()?.textContent).toBe('Заявки сотрудников');
        expect(applications()?.getAttribute('href')).toBe('/dashboard/role-applications');
        expect(screen.queryByRole('status')).toBeNull();
    }
});

test('whoever does not decide on applications does not see them', () => {
    render(<StaffPageClient initialRows={[]} staffApplications={null} reception />);
    expect(applications()).toBeNull();
    expect(screen.getByTestId('reception-entry').getAttribute('href')).toBe('/dashboard/reception');
});
