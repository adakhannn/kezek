/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';

const mockRefresh = jest.fn();

jest.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: mockRefresh }),
}));

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: jest.fn(),
}));

const setLocale = jest.fn();
const trigger = () => screen.getByRole('button', { name: 'Язык: Русский' });
const open = () => {
    render(<LanguageSwitcher />);
    fireEvent.click(trigger());
};

describe('LanguageSwitcher', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (useLanguage as jest.Mock).mockReturnValue({
            locale: 'ru',
            setLocale,
            t: (key: string, fallback?: string) => (
                key === 'header.language' ? 'Язык' : (fallback ?? key)
            ),
        });
    });

    it('shows the current language by its own name without opening anything', () => {
        render(<LanguageSwitcher />);

        expect(trigger().textContent).toBe('Русский');
        expect(trigger().getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('lists every language in its own words, marked for speech, with the current one focused', () => {
        open();

        expect(screen.getByRole('menu', { name: 'Язык' })).toBeTruthy();
        const items = screen.getAllByRole('menuitemradio');
        expect(items.map((item) => [item.textContent, item.getAttribute('lang'), item.getAttribute('aria-checked')])).toEqual([
            ['Кыргызча', 'ky', 'false'],
            ['Русский', 'ru', 'true'],
            ['English', 'en', 'false'],
        ]);
        expect(document.activeElement).toBe(items[1]);
    });

    it('switches the language, refreshes the server text, closes and returns the focus', () => {
        open();
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }));

        expect(setLocale).toHaveBeenCalledWith('en');
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger());
    });

    it('picking the language already shown makes it a choice and does not refresh the page', () => {
        open();
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Русский' }));

        expect(setLocale).toHaveBeenCalledWith('ru');
        expect(mockRefresh).not.toHaveBeenCalled();
    });

    it('opens from the closed button with the down arrow', () => {
        render(<LanguageSwitcher />);
        fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
        expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: 'Русский' }));
    });

    it('moves with the arrow keys and closes on Escape or a press outside', () => {
        open();
        const items = screen.getAllByRole('menuitemradio');
        fireEvent.keyDown(items[1], { key: 'ArrowDown' });
        expect(document.activeElement).toBe(items[2]);
        fireEvent.keyDown(items[2], { key: 'ArrowDown' });
        expect(document.activeElement).toBe(items[0]);
        fireEvent.keyDown(items[0], { key: 'Escape' });
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger());

        fireEvent.click(trigger());
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole('menu')).toBeNull();
    });
});
