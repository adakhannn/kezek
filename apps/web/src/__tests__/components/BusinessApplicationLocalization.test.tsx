/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';
import { BusinessApplicationPageContent } from '@/app/business/apply/BusinessApplicationPageContent';

const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({
    useRouter: () => mockRouter,
}));

function renderPage(isAuthenticated: boolean) {
    return render(
        <LanguageProvider>
            <LanguageSwitcher />
            {isAuthenticated ? (
                <BusinessApplicationPageContent
                    isAuthenticated
                    categories={[{ slug: 'barbershop', name: 'Барбершоп' }]}
                    initialValues={{ contact_name: 'Ада', phone: '+996555123456', business_name: 'Салон', category: 'barbershop' }}
                    application={null}
                    telegramReady={false}
                />
            ) : <BusinessApplicationPageContent isAuthenticated={false} />}
        </LanguageProvider>,
    );
}
function switchTo(name: string) {
    fireEvent.click(screen.getByTestId('language-trigger'));
    fireEvent.click(screen.getByRole('menuitemradio', { name }));
}

describe('Business application localization', () => {
    beforeEach(() => {
        window.localStorage.clear();
        document.cookie = 'kezek_lang=ru; path=/';
        document.documentElement.lang = 'ru';
    });

    it('gives a guest one title and one button, in the three languages', () => {
        renderPage(false);

        expect(screen.getAllByRole('heading')).toHaveLength(1);
        expect(screen.getByRole('heading', { name: 'Подключить бизнес к Kelchi' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Войти и продолжить' }).getAttribute('href')).toBe('/auth/sign-in?redirect=/business/apply');
        expect(screen.getByRole('link', { name: 'Что Kelchi даёт бизнесу' }).getAttribute('href')).toBe('/business');

        switchTo('Кыргызча');
        expect(screen.getByRole('heading', { name: 'Бизнести Kelchi\'ге кошуу' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Кирүү жана улантуу' })).toBeTruthy();
        expect(document.documentElement.lang).toBe('ky');

        switchTo('English');
        expect(screen.getByRole('heading', { name: 'Connect a business to Kelchi' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Sign in and continue' })).toBeTruthy();
        expect(document.documentElement.lang).toBe('en');
    });

    it('switches the labels, the button and the answer of the server', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            json: async () => ({ ok: false, code: 'active_limit' }),
        });
        const { container } = renderPage(true);
        expect(screen.getByLabelText('Ваше имя')).toBeTruthy();

        switchTo('English');
        expect(screen.getByLabelText('Your name')).toBeTruthy();
        expect(screen.getByLabelText('Type of services')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Submit application' })).toBeTruthy();
        expect(screen.queryByText('Отправить заявку')).toBeNull();

        fireEvent.submit(container.querySelector('form')!);
        await waitFor(() => expect(screen.getByText(
            'You already have the maximum number of active applications. Wait for a decision or cancel an unnecessary application.',
        )).toBeTruthy());

        switchTo('Кыргызча');
        expect(screen.getByText(
            'Активдүү арыздардын максималдуу санына жеттиңиз. Чечимди күтүңүз же керексиз арызды жокко чыгарыңыз.',
        )).toBeTruthy();
    });
});
