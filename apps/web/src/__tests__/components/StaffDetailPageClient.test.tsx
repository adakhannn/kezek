/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import StaffDetailPageClient from '@/app/dashboard/staff/[id]/StaffDetailPageClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});
jest.mock('@/app/dashboard/staff/StaffForm', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/dashboard/staff/[id]/StaffServicesEditor', () => ({ __esModule: true, default: () => null }));

type Props = React.ComponentProps<typeof StaffDetailPageClient>;
const CENTRE = { id: 'branch', name: 'Центр', is_active: true };
const NO_ACCESS: Props['access'] = { has_account: false, own: false, account: null, invited: false, link: null };
const show = (over: Partial<Props> & { active?: boolean } = {}) => render(<StaffDetailPageClient
    staff={{ id: 'staff', full_name: 'Айгуль', email: null, phone: '+996555123456', branch_id: 'branch', is_active: over.active ?? true, percent_master: 60, percent_salon: 40, hourly_rate: null }}
    branches={[CENTRE]} reviews={[]} access={NO_ACCESS} {...over}
/>);
const review = (id: number) => ({
    id: String(id), rating: 5, comment: `Отзыв ${id}`, created_at: '2026-12-01T05:00:00Z', booking_id: String(id), service_name: 'Стрижка',
    start_at: '2026-12-01T04:00:00Z', end_at: '2026-12-01T05:00:00Z', client_name: 'Нургуль', client_phone: null,
});

test('the head says who and where, and opens the other pages of the master', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Айгуль');
    expect(screen.getByText('Центр · +996 555 123 456')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'График' }).getAttribute('href')).toBe('/dashboard/staff/staff/schedule');
    expect(screen.queryByRole('button', { name: 'Перевести сотрудника' })).toBeNull();
});

test('a master without working hours is said to be impossible to book', () => {
    const { unmount } = show({ hasSchedule: false });
    expect(screen.getByRole('link', { name: 'Задать график' }).getAttribute('href')).toBe('/dashboard/staff/staff/schedule#week');
    unmount();
    // Could not be read: nothing is claimed.
    show({ hasSchedule: null });
    expect(screen.queryByText('Нет графика работы')).toBeNull();
});

test('a hidden card can only be brought back', () => {
    show({ active: false, hasSchedule: false });
    expect(screen.getByRole('button', { name: 'Восстановить' })).toBeTruthy();
    expect(screen.queryByText('Нет графика работы')).toBeNull();
    expect(screen.queryByTestId('staff-access')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Уволить сотрудника' })).toBeNull();
});

test('a transfer is offered only with a second branch', () => {
    show({ branches: [CENTRE, { id: 'south', name: 'Юг', is_active: true }] });
    expect(screen.getByRole('button', { name: 'Перевести сотрудника' })).toBeTruthy();
});

test('five reviews at once, the rest with a tap', () => {
    show({ reviews: Array.from({ length: 7 }, (_, index) => review(index)) });
    expect(screen.getAllByText(/^Отзыв /)).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Показать все отзывы: 7' }));
    expect(screen.getAllByText(/^Отзыв /)).toHaveLength(7);
});

test('substitutes the configured rating window in the staff detail description', () => {
    show({ ratingWeights: { reviews: 35, productivity: 25, loyalty: 20, discipline: 20, windowDays: 45 } });
    expect(screen.getByText('Каждый рабочий день влияет на рейтинг за последние 45 дней.')).toBeTruthy();
    expect(screen.queryByText(/\{days\}/)).toBeNull();
    expect(screen.getByTestId('rating-index-caption')).toBeTruthy();
});
