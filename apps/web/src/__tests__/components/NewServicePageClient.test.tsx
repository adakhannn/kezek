/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { branchesRu } from '@/app/_components/i18n/dictionaries/branches.ru';
import { servicesRu } from '@/app/_components/i18n/dictionaries/services.ru';
import NewServicePageClient from '@/app/dashboard/services/new/NewServicePageClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ({ ...branchesRu, ...servicesRu } as Record<string, string>)[key] ?? fallback ?? key }),
}));

test('without a branch the page offers the branch instead of a form that cannot be saved', () => {
    render(<NewServicePageClient branches={[]} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Новая услуга');
    expect(screen.getByRole('link', { name: 'Добавить филиал' }).getAttribute('href')).toBe('/dashboard/branches/new');
    expect(screen.queryByRole('textbox')).toBeNull();
});

test('the only branch is chosen already; «Выбрать все» appears with a second one', () => {
    const { unmount } = render(<NewServicePageClient branches={[{ id: 'b1', name: 'Центр' }]} />);
    expect((screen.getByRole('checkbox', { name: 'Центр' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('button', { name: 'Выбрать все' })).toBeNull();
    unmount();
    render(<NewServicePageClient branches={[{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }]} />);
    expect((screen.getByRole('checkbox', { name: 'Центр' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Выбрать все' })).toBeTruthy();
});
