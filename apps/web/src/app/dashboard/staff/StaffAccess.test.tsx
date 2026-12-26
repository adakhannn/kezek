/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { StaffAccess } from './StaffAccess';

import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

/* «Вход в Kelchi» of a master's card: a one-time link the owner sends themself (docs/api/STAFF_AND_FINANCE.md). */

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});

const LINK = 'https://kezek.example/invite#token';
const MASTER = { id: 'staff-1', name: 'Айгуль', phone: '+996555123456' };
const NOBODY = { has_account: false, own: false, account: null, invited: false, link: null };
const LINKED = { ...NOBODY, has_account: true, account: { name: 'Айбек', contact: 'ai•••@gmail.com', administrator: false } };
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
const fetchMock = jest.fn();
const changed = jest.fn();
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
    fetchMock.mockReset();
    changed.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    window.addEventListener(PAGES_CHANGED_EVENT, changed);
});
afterEach(() => window.removeEventListener(PAGES_CHANGED_EVENT, changed));

test('a master without an account: the link is made once and goes to their WhatsApp with a ready text', async () => {
    fetchMock.mockResolvedValue(answer(200, { ok: true, data: { link: LINK, expires_at: '2027-01-02T06:00:00Z' } }));
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<StaffAccess staff={MASTER} bizName="Салон Гульмира" />);
    expect(screen.getByRole('link', { name: 'Найти аккаунт по телефону или почте' }).getAttribute('href')).toBe('/dashboard/staff/new?staff=staff-1');

    fireEvent.click(button('Пригласить по ссылке'));
    const whatsapp = await screen.findByRole('link', { name: 'Отправить в WhatsApp' });
    expect(fetchMock).toHaveBeenCalledWith('/api/staff/staff-1/invitation/link', { method: 'POST' });
    const href = new URL(whatsapp.getAttribute('href')!);
    expect(href.origin + href.pathname).toBe('https://wa.me/996555123456');
    expect(href.searchParams.get('text')).toBe(`Здравствуйте, Айгуль! «Салон Гульмира» приглашает вас в Kelchi: там ваши записи и график. Откройте ссылку и войдите: ${LINK}`);
    expect(screen.getByText(/действует до 2 янв/)).toBeTruthy();
    expect(changed).toHaveBeenCalledTimes(1);

    fireEvent.click(button('Скопировать ссылку'));
    expect(await screen.findByText('Ссылка скопирована')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(LINK);
});

test('the link is shown to be selected by hand when the browser does not copy', async () => {
    fetchMock.mockResolvedValue(answer(200, { ok: true, data: { link: LINK, expires_at: '2027-01-02T06:00:00Z' } }));
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error('denied')) } });
    render(<StaffAccess staff={{ ...MASTER, phone: null }} bizName={null} />);
    fireEvent.click(button('Пригласить по ссылке'));
    // No phone on the card: WhatsApp asks whom to send it to.
    expect((await screen.findByRole('link', { name: 'Отправить в WhatsApp' })).getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(screen.queryByText(LINK)).toBeNull();
    fireEvent.click(button('Скопировать ссылку'));
    expect(await screen.findByText(LINK)).toBeTruthy();
});

test('a link made earlier waits: it can be replaced or taken back', async () => {
    fetchMock.mockResolvedValue(answer(200, { ok: true, data: { invitation_id: null } }));
    render(<StaffAccess staff={MASTER} bizName="Салон" access={{ ...NOBODY, link: { created_at: '2026-12-26T06:00:00Z', expires_at: '2027-01-02T06:00:00Z' } }} />);
    expect(screen.getByText(/Приглашение по ссылке ждёт ответа\. Ссылка действует до 2 янв/)).toBeTruthy();
    expect(button('Сделать новую ссылку')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();

    fireEvent.click(button('Отменить приглашение'));
    expect(await screen.findByRole('button', { name: 'Пригласить по ссылке' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/staff/staff-1/invitation/cancel', { method: 'POST' });
    expect(changed).toHaveBeenCalledTimes(1);
});

test('an invited account can still be sent a link', () => {
    render(<StaffAccess staff={MASTER} bizName="Салон" access={{ ...NOBODY, invited: true }} />);
    expect(screen.getByText('Приглашение отправлено. Мастер увидит его в Kelchi и сможет принять.')).toBeTruthy();
    expect(button('Пригласить по ссылке')).toBeTruthy();
    expect(button('Отменить приглашение')).toBeTruthy();
});

test('a refusal is told in the words of the server, a lost connection in ours', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { ok: false, error: 'card_linked', message: 'Эта карточка уже связана с аккаунтом.' })).mockRejectedValueOnce(new Error('offline'));
    render(<StaffAccess staff={MASTER} bizName="Салон" />);
    fireEvent.click(button('Пригласить по ссылке'));
    expect((await screen.findByRole('alert')).textContent).toContain('Эта карточка уже связана с аккаунтом.');
    fireEvent.click(button('Пригласить по ссылке'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Не получилось. Проверьте интернет и повторите.'));
    expect(changed).not.toHaveBeenCalled();
});

test('a linked card says whose account it is; another person is taken off it, and the master can be invited again', async () => {
    fetchMock.mockResolvedValue(answer(200, { ok: true, data: { detached: true } }));
    const { rerender } = render(<StaffAccess staff={MASTER} bizName="Салон" access={LINKED} />);
    expect(screen.getByText('Мастер входит в Kelchi со своего телефона и видит свои записи и график.')).toBeTruthy();
    expect(screen.getByText('Аккаунт: Айбек · ai•••@gmail.com')).toBeTruthy();

    fireEvent.click(button('Отключить аккаунт'));
    const question = await screen.findByRole('dialog');
    expect(question.textContent).toContain('карточки «Айгуль»');
    expect(question.textContent).not.toContain('администратора');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole('button', { name: 'Отключить аккаунт' }));

    expect(await screen.findByText('Аккаунт отключён.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/staff/staff-1/account/detach', { method: 'POST' });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(button('Пригласить по ссылке')).toBeTruthy();

    // The page is read again, and later the master comes by the new link while the card is still open.
    rerender(<StaffAccess staff={MASTER} bizName="Салон" access={NOBODY} />);
    expect(screen.getByText('Аккаунт отключён.')).toBeTruthy();
    rerender(<StaffAccess staff={MASTER} bizName="Салон" access={{ ...LINKED, account: { name: 'Айгуль', contact: '•••• 34 56', administrator: false } }} />);
    expect(screen.getByText('Аккаунт: Айгуль · •••• 34 56')).toBeTruthy();
    expect(screen.queryByText('Аккаунт отключён.')).toBeNull();
});

test('the question says that an administrator loses these rights too; a refusal stays on the card', async () => {
    fetchMock.mockResolvedValue(answer(403, { ok: false, error: 'forbidden', message: 'Отключить его может только владелец.' }));
    render(<StaffAccess staff={MASTER} bizName="Салон" access={{ ...LINKED, account: { name: null, contact: null, administrator: true } }} />);
    expect(screen.queryByText(/^Аккаунт:/)).toBeNull();
    fireEvent.click(button('Отключить аккаунт'));
    const question = await screen.findByRole('dialog');
    expect(question.textContent).toContain('он потеряет и права администратора');
    fireEvent.click(within(question).getByRole('button', { name: 'Отключить аккаунт' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Отключить его может только владелец.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
});

test('a hidden card: its account cannot get in now, and would again after the card is restored', () => {
    render(<StaffAccess staff={MASTER} bizName="Салон" access={LINKED} active={false} />);
    expect(screen.getByText(/Карточка скрыта, и вход для этого аккаунта закрыт/)).toBeTruthy();
    expect(button('Отключить аккаунт')).toBeTruthy();
});

test('the own card of the owner has nothing to press', () => {
    render(<StaffAccess staff={MASTER} bizName="Салон" access={{ ...NOBODY, has_account: true, own: true }} />);
    expect(screen.getByText('Это ваша карточка, она связана с вашим аккаунтом.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
});
