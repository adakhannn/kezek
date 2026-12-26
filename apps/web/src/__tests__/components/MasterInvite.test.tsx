/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { MasterInviteClient } from '@/app/invite/MasterInviteClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const texts = jest.requireActual('@/app/_components/i18n/dictionaries').ru as Record<string, string>;
const KEPT = 'kezek.staffInvitation';
const OFFER = { accepted: false, business_name: 'Салон Ак', branch_name: 'Центр', staff_name: 'Чолпон' };
const OTHER_ACCOUNT = '/auth/sign-in?switch=1&redirect=%2Finvite';
const fetchMock = jest.fn();
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });

beforeEach(() => {
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t: (key: string) => texts[key] ?? key } as unknown as ReturnType<typeof useLanguage>);
    fetchMock.mockReset();
    global.fetch = fetchMock;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/invite');
});

test('the link leaves the address at once and survives the sign-in', async () => {
    window.history.replaceState(null, '', '/invite#one-time-token');
    render(<MasterInviteClient signedIn={false} account={null} />);
    expect((await screen.findByRole('link', { name: 'Войти' })).getAttribute('href')).toBe('/auth/sign-in?redirect=%2Finvite');
    expect(screen.queryByTestId('signed-in-as')).toBeNull();
    expect(window.location.hash).toBe('');
    expect(window.sessionStorage.getItem(KEPT)).toBe('one-time-token');
    // Nothing is asked before the person is known.
    expect(fetchMock).not.toHaveBeenCalled();
});

test('who invites, to which card, and one press; nothing is accepted before it', async () => {
    window.sessionStorage.setItem(KEPT, 'one-time-token');
    fetchMock.mockResolvedValueOnce(answer({ ok: true, data: OFFER })).mockResolvedValueOnce(answer({ ok: true, data: { ...OFFER, accepted: true } }));
    render(<MasterInviteClient signedIn account="Анара" />);
    expect(await screen.findByText('«Салон Ак» приглашает вас работать мастером.')).toBeTruthy();
    expect(screen.getByText('Чолпон · Центр')).toBeTruthy();
    // On a shared computer another person may be signed in: the page names them before the press and lets the master sign in.
    expect(screen.getByTestId('signed-in-as').textContent).toBe('Вы вошли как Анара. Войти под другим аккаунтом');
    expect(screen.getByRole('link', { name: 'Войти под другим аккаунтом' }).getAttribute('href')).toBe(OTHER_ACCOUNT);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/staff-invitations/link/preview']);

    fireEvent.click(screen.getByRole('button', { name: 'Принять' }));
    expect((await screen.findByRole('status')).textContent).toBe('Готово. Вы в команде «Салон Ак».');
    expect(screen.getByRole('link', { name: 'Открыть мой кабинет' }).getAttribute('href')).toBe('/staff');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ token: 'one-time-token' });
    expect(window.sessionStorage.getItem(KEPT)).toBeNull();
});

test('a link used by the same person before opens the cabinet', async () => {
    window.history.replaceState(null, '', '/invite#one-time-token');
    fetchMock.mockResolvedValue(answer({ ok: true, data: { ...OFFER, accepted: true } }));
    render(<MasterInviteClient signedIn account="Анара" />);
    expect(await screen.findByText('Готово. Вы в команде «Салон Ак».')).toBeTruthy();
    expect(screen.queryByTestId('signed-in-as')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
});

test('a link that is over says so in the words of the server, a lost connection in ours', async () => {
    window.history.replaceState(null, '', '/invite#one-time-token');
    fetchMock.mockResolvedValue(answer({ ok: false, error: 'link_expired', message: 'Срок ссылки вышел. Попросите новую.' }, false));
    const over = render(<MasterInviteClient signedIn account={null} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Срок ссылки вышел. Попросите новую.');
    // «Вы владелец бизнеса», «у вас уже есть карточка»: another account is the way out. Without a name there is only the link.
    expect(screen.getByTestId('signed-in-as').textContent).toBe('Войти под другим аккаунтом');
    expect(screen.queryByText(texts['cabinet.staffLink.loading'])).toBeNull();
    expect(screen.queryByRole('button', { name: 'Принять' })).toBeNull();
    over.unmount();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    render(<MasterInviteClient signedIn account="Анара" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Не получилось. Проверьте интернет и повторите.');
});

test('a cut link asks for the whole one', async () => {
    render(<MasterInviteClient signedIn account="Анара" />);
    expect(await screen.findByText(/Ссылка неполная/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
});
