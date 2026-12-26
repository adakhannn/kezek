/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { branchesRu } from '@/app/_components/i18n/dictionaries/branches.ru';
import { dashboardRu } from '@/app/_components/i18n/dictionaries/dashboard.ru';
import { servicesRu } from '@/app/_components/i18n/dictionaries/services.ru';
import NewServicePageClient from '@/app/dashboard/services/new/NewServicePageClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ({ ...branchesRu, ...dashboardRu, ...servicesRu } as Record<string, string>)[key] ?? fallback ?? key }),
}));

test('without a branch the page offers the branch instead of a form that cannot be saved', () => {
    render(<NewServicePageClient branches={[]} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Новая услуга');
    expect(screen.getByRole('link', { name: 'Добавить филиал' }).getAttribute('href')).toBe('/dashboard/branches/new');
    expect(screen.queryByRole('textbox')).toBeNull();
});

test('the only branch is not asked; several are all ticked, with one press for all of them from the fourth on', () => {
    const branches = ['Центр', 'Юг', 'Запад', 'Восток'].map((name, index) => ({ id: `b${index}`, name }));
    const { unmount } = render(<NewServicePageClient branches={branches.slice(0, 1)} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    unmount();
    const two = render(<NewServicePageClient branches={branches.slice(0, 2)} />);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /всё/ })).toBeNull();
    two.unmount();
    render(<NewServicePageClient branches={branches} />);
    fireEvent.click(screen.getByRole('button', { name: 'Снять всё' }));
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать всё' }));
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(4);
});

test('a long list of masters is folded under its count', () => {
    const masters = Array.from({ length: 9 }, (_, index) => ({ id: `m${index}`, name: `Мастер ${index}`, branch_id: 'b1' }));
    render(<NewServicePageClient branches={[{ id: 'b1', name: 'Центр' }]} masters={masters} />);
    const list = within(screen.getByTestId('service-new-masters'));
    expect(list.getByText('Выбрано: 9 из 9')).toBeTruthy();
    fireEvent.click(list.getByRole('checkbox', { name: 'Мастер 3' }));
    expect(list.getByText('Выбрано: 8 из 9')).toBeTruthy();
});
