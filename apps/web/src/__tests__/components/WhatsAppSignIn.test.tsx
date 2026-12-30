/** @jest-environment jsdom */
/** The code from WhatsApp leads like every other sign-in: to the cabinet, or back to the page the person came from (B-117). */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import WhatsAppAuthPage from '@/app/auth/whatsapp/page';
import { exchangeWhatsAppWebSession, startWhatsAppWebAuth, verifyWhatsAppWebOtp } from '@/app/auth/whatsapp/whatsAppWebAuthClient';
import { supabase } from '@/lib/supabaseClient';

let mockAddress = new URLSearchParams();
const mockRouter = { replace: jest.fn(), push: jest.fn(), refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, useSearchParams: () => mockAddress }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key, locale: 'ru' }) }));
jest.mock('@/lib/authPkceClient', () => ({ createAuthProof: async () => ({ codeChallenge: 'challenge', codeVerifier: 'verifier' }) }));
jest.mock('@/app/auth/whatsapp/whatsAppWebAuthClient', () => ({ startWhatsAppWebAuth: jest.fn(), verifyWhatsAppWebOtp: jest.fn(), exchangeWhatsAppWebSession: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { setSession: jest.fn() }, rpc: jest.fn() } }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';

async function enterTheCode() {
    render(<WhatsAppAuthPage />);
    fireEvent.change(document.getElementById('phone')!, { target: { value: '+996 555 123 456' } });
    await act(async () => { fireEvent.submit(document.getElementById('phone')!.closest('form')!); });
    fireEvent.change(document.getElementById('otp')!, { target: { value: '123456' } });
    await act(async () => { fireEvent.submit(document.getElementById('otp')!.closest('form')!); });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAddress = new URLSearchParams();
    jest.mocked(startWhatsAppWebAuth).mockResolvedValue({ attemptId: 'a1', maskedDestination: null } as never);
    jest.mocked(verifyWhatsAppWebOtp).mockResolvedValue({ status: 'approved', exchangeCode: 'e1' } as never);
    jest.mocked(exchangeWhatsAppWebSession).mockResolvedValue({ accessToken: 'a1', refreshToken: 'r1' } as never);
    jest.mocked(supabase.auth.setSession).mockResolvedValue({ data: { user: { id: ME }, session: {} }, error: null } as never);
    jest.mocked(supabase.rpc).mockResolvedValue({ data: viewerAnswer(ME, { staff_card: true }), error: null } as never);
});

test.each([
    ['a master who pressed «Войти» goes to their work', '', '/staff', 1],
    ['who came from the page of a place goes back to it', '/b/e2e-salon/booking?step=5', '/b/e2e-salon/booking?step=5', 0],
])('%s', async (_name, redirect, place, questions) => {
    if (redirect) mockAddress = new URLSearchParams({ redirect });
    await enterTheCode();
    expect(supabase.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
    // The form with the used code does not stay behind «Назад».
    expect(mockRouter.replace.mock.calls).toEqual([[place]]);
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledTimes(questions);
});

test('a session that was not opened leads nowhere and says so', async () => {
    jest.mocked(supabase.auth.setSession).mockResolvedValue({ data: { user: null, session: null }, error: { message: 'expired' } } as never);
    await enterTheCode();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('auth.whatsapp.error.session');
});
