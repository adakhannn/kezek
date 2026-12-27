/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { SignInPageView } from '@/app/auth/sign-in/SignInPageView';
import { authRu as ru } from '@/app/_components/i18n/dictionaries/auth.ru';
import { authKy as ky } from '@/app/_components/i18n/dictionaries/auth.ky';

jest.mock('next/image', () => ({
    __esModule: true,
    default: (props: { alt: string; src: string }) => <span data-src={props.src} aria-label={props.alt} />,
}));
jest.mock('@/components/auth/TelegramBotLogin', () => ({
    TelegramBotLogin: () => <button type="button">Продолжить с Telegram</button>,
}));
jest.mock('@/components/auth/TelegramLoginWidget', () => ({
    TelegramLoginWidget: () => <button type="button">Продолжить с Telegram</button>,
}));

function tFrom(dict: Record<string, string>) {
    return (key: string, fallback?: string) => dict[key] ?? fallback ?? key;
}

function renderView(overrides: Partial<Parameters<typeof SignInPageView>[0]> = {}) {
    return render(
        <SignInPageView
            t={tFrom(ru as Record<string, string>)}
            sending={false}
            error={null}
            redirectParam="/cabinet"
            signInWithGoogle={jest.fn(async () => {})}
            signInWithYandex={jest.fn(async () => {})}
            handleTelegramError={jest.fn()}
            whatsAppSignInEnabled
            {...overrides}
        />,
    );
}

describe('SignInPageView (client design §4.8)', () => {
    test('the two applications are under the methods, except for who came from one of them', () => {
        const { unmount } = renderView();
        const links = within(screen.getByTestId('sign-in-for-business')).getAllByRole('link');
        expect(links.map((link) => link.getAttribute('href'))).toEqual(['/business', '/business/staff-apply']);
        unmount();
        renderView({ redirectParam: '/business/apply' });
        expect(screen.queryByTestId('sign-in-for-business')).toBeNull();
    });

    test('inside Instagram the page says so instead of a Google button that cannot work', () => {
        const { unmount } = renderView({ insideApp: 'Instagram' });
        expect(screen.getByText('Вы открыли Kelchi внутри Instagram')).toBeTruthy();
        expect(screen.getByText(/Войдите через Telegram или Яндекс/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Продолжить с Google' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Продолжить с Telegram' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Продолжить с Яндекс' })).toBeTruthy();
        unmount();
        renderView({ insideApp: '', t: tFrom(ky as Record<string, string>) });
        expect(screen.getByText('Kelchi башка тиркеменин ичинде ачылды')).toBeTruthy();
    });

    test('one title and lead, methods in order, no benefits panel', () => {
        renderView();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Вход в Kelchi');
        expect(screen.getByText('Без пароля — через аккаунт, который у вас уже есть.')).toBeTruthy();
        const methods = Array.from(screen.getByTestId('sign-in').querySelectorAll('button, a'))
            .map((el) => el.textContent?.trim())
            .filter((text) => text?.startsWith('Продолжить'));
        expect(methods).toEqual([
            'Продолжить с Google',
            'Продолжить с Telegram',
            'Продолжить с WhatsApp',
            'Продолжить с Яндекс',
        ]);
        expect(screen.queryByText('Быстро и безопасно')).toBeNull();
    });

    test('WhatsApp keeps the return path; it is hidden when switched off', () => {
        const { unmount } = renderView();
        expect(screen.getByRole('link', { name: 'Продолжить с WhatsApp' }).getAttribute('href')).toBe(
            '/auth/whatsapp?redirect=%2Fcabinet',
        );
        unmount();
        renderView({ whatsAppSignInEnabled: false });
        expect(screen.queryByRole('link', { name: 'Продолжить с WhatsApp' })).toBeNull();
    });

    test('an error shows above the methods and the methods stay enabled', () => {
        renderView({ error: 'Не удалось войти' });
        expect(screen.getByText('Не удалось войти')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Продолжить с Google' }) as HTMLButtonElement).disabled).toBe(false);
    });

    test('the legal line links the terms and the privacy policy, in Kyrgyz word order too', () => {
        const { unmount } = renderView();
        const legal = screen.getByTestId('sign-in-legal');
        expect(legal.textContent).toBe('Продолжая, вы соглашаетесь с условиями и политикой конфиденциальности.');
        expect(within(legal).getByRole('link', { name: 'условиями' }).getAttribute('href')).toBe('/terms');
        expect(within(legal).getByRole('link', { name: 'политикой конфиденциальности' }).getAttribute('href')).toBe('/privacy');
        unmount();
        renderView({ t: tFrom(ky as Record<string, string>) });
        expect(screen.getByTestId('sign-in-legal').textContent).toBe('Улантсаңыз, шарттарга жана купуялык саясатына макул болосуз.');
    });
});
