/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react';

import { Footer } from '@/app/_components/Footer';
import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';

jest.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: jest.fn() }),
    usePathname: () => '/',
}));

describe('Footer localization', () => {
    beforeEach(() => {
        window.localStorage.clear();
        document.cookie = 'kezek_lang=ru; path=/';
    });

    it('switches business entry links with the shared locale', () => {
        render(
            <LanguageProvider>
                <LanguageSwitcher />
                <Footer />
            </LanguageProvider>,
        );

        fireEvent.click(screen.getByTestId('language-trigger'));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Кыргызча' }));
        expect(screen.getByRole('link', { name: 'Бизнести кошуу' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Кызматкер болуп кошулуу' })).toBeTruthy();

        fireEvent.click(screen.getByTestId('language-trigger'));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }));
        expect(screen.getByRole('link', { name: 'Add your business' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Join as staff' })).toBeTruthy();
    });
});
