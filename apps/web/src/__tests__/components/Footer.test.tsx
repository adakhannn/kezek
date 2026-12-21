/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';

import { Footer } from '@/app/_components/Footer';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: jest.fn(),
}));

describe('Footer', () => {
    it('uses translations for the business links', () => {
        (useLanguage as jest.Mock).mockReturnValue({
            t: (key: string, fallback?: string) => {
                const translations: Record<string, string> = {
                    'footer.connectBusiness': 'Бизнести кошуу',
                    'footer.joinBusiness': 'Бизнеске кошулуу',
                };
                return translations[key] ?? fallback ?? key;
            },
        });

        render(<Footer />);

        expect(screen.getByRole('link', { name: 'Бизнести кошуу' }).getAttribute('href'))
            .toBe('/business/apply');
        expect(screen.getByRole('link', { name: 'Бизнеске кошулуу' }).getAttribute('href'))
            .toBe('/business/staff-apply');
    });

    it('audit P2: «Лучшие мастера» only when some city has an open ranking', () => {
        (useLanguage as jest.Mock).mockReturnValue({ t: (key: string, fallback?: string) => fallback ?? key });
        const { unmount } = render(<Footer />);
        expect(screen.queryByRole('link', { name: 'Лучшие мастера' })).toBeNull();
        unmount();
        render(<Footer topOpen />);
        expect(screen.getByRole('link', { name: 'Лучшие мастера' }).getAttribute('href')).toBe('/top');
    });
});
