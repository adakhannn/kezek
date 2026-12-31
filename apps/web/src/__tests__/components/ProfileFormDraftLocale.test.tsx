/** @jest-environment jsdom */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import ProfileForm from '@/app/cabinet/components/ProfileForm';
import { supabase } from '@/lib/supabaseClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getUser: jest.fn() }, from: jest.fn() } }));
jest.mock('@/app/cabinet/components/AccountDeletionPanel', () => ({ AccountDeletionPanel: () => null }));
jest.mock('@/app/cabinet/components/TelegramBotLink', () => ({ TelegramBotLink: () => null }));
jest.mock('@/app/cabinet/components/TelegramLinkWidget', () => ({ TelegramLinkWidget: () => null }));
jest.mock('@/app/cabinet/components/ConnectionUnlinkConfirmation', () => ({ ConnectionUnlinkConfirmation: () => null }));

type Locale = 'ru' | 'en' | 'ky';
const dictionaries = { ru, en, ky };
const initialName = 'LIVE TEST CLIENT FIXTURE';
let locale: Locale;
let mockProfileRead: jest.Mock;
let originalFetch: typeof fetch;

function selectLocale(next: Locale) {
    locale = next;
    (useLanguage as jest.Mock).mockReturnValue({
        locale,
        t: (key: string, fallback?: string) => dictionaries[locale][key] ?? fallback ?? key,
    });
}
function text(key: string) { return dictionaries[locale][key]; }

beforeEach(() => {
    jest.clearAllMocks();
    selectLocale('ru');
    originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true, data: [] }) })) as jest.Mock;
    mockProfileRead = jest.fn(async () => ({ data: { full_name: initialName, phone: null, whatsapp_phone: null, notify_email: false }, error: null }));
    (supabase.auth.getUser as jest.Mock).mockResolvedValue({ data: { user: { id: 'fixture-client', identities: [{ provider: 'google' }] } } });
    (supabase.from as jest.Mock).mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: mockProfileRead }) }) });
});
afterEach(() => { global.fetch = originalFetch; });

async function mount() {
    const view = render(<ProfileForm />);
    await screen.findByDisplayValue(initialName);
    await waitFor(() => expect(screen.queryByText(text('common.loading'))).toBeNull());
    return view;
}

/** The bodies of the saves so far. */
function savedProfiles() {
    return (global.fetch as jest.Mock).mock.calls.filter(([url]) => url === '/api/profile/update').map(([, init]) => JSON.parse(init.body));
}

it('loads a clean profile once without submitting', async () => {
    await mount();
    expect(mockProfileRead).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: text('cabinet.profile.save'), exact: true })).toBeNull();
    expect(global.fetch).toHaveBeenCalledWith('/api/profile/notification-emails');
    expect(global.fetch).toHaveBeenCalledTimes(1);
});

it.each(['ru', 'ky', 'en'] as const)('the switch of WhatsApp says when it is used, and before the number is connected what to do (%s)', async (language) => {
    selectLocale(language);
    const first = await mount();
    expect(screen.getByText(text('cabinet.profile.notifications.whatsapp.notConnected'))).toBeTruthy();
    expect(screen.queryByText(text('cabinet.profile.notifications.whatsapp.hint'))).toBeNull();
    first.unmount();
    mockProfileRead.mockResolvedValue({ data: { full_name: initialName, phone: null, whatsapp_phone: '+996700000003', whatsapp_verified: true, notify_whatsapp: true, notify_email: false }, error: null });
    await mount();
    expect(text('cabinet.profile.notifications.whatsapp.hint')).toMatch(/Telegram.*Kelchi/);
    expect(screen.getByText(text('cabinet.profile.notifications.whatsapp.hint'))).toBeTruthy();
    expect(screen.queryByText(text('cabinet.profile.notifications.whatsapp.notConnected'))).toBeNull();
});

it.each([
    ['a number connected here is not silent: until now "off" only meant that nothing was connected (B-126)', {}, 'cabinet.profile.connections.connect', true],
    ['another number keeps the choice of the person', { whatsapp_phone: '+996700000003', whatsapp_verified: true, notify_whatsapp: false }, 'cabinet.profile.whatsapp.confirmNewNumber', false],
])('%s', async (_name, stored, connect, expected) => {
    mockProfileRead.mockResolvedValue({ data: { full_name: initialName, phone: null, whatsapp_phone: null, notify_email: false, notify_whatsapp: true, ...stored }, error: null });
    await mount();
    const button = (key: string) => screen.getAllByRole('button', { name: text(key), exact: true }).at(-1)!;
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.whatsapp.phone.label'), exact: true }), { target: { value: '700000009' } });
    fireEvent.click(button(connect));
    fireEvent.change(await screen.findByRole('textbox', { name: text('cabinet.profile.whatsapp.code.label'), exact: true }), { target: { value: '123456' } });
    await act(async () => { fireEvent.click(button('cabinet.profile.whatsapp.verify')); });
    expect((screen.getByRole('checkbox', { name: 'WhatsApp' }) as HTMLInputElement).checked).toBe(expected);
    // The number alone is saved already: there is nothing left to save.
    expect(screen.queryByRole('button', { name: text('cabinet.profile.save'), exact: true })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.name.label'), exact: true }), { target: { value: 'LIVE TEST DRAFT' } });
    await act(async () => { fireEvent.click(button('cabinet.profile.save')); });
    // The switch was not turned here, so it is not saved with the name.
    expect(savedProfiles()).toEqual([{ full_name: 'LIVE TEST DRAFT', phone: null, notify_email: false, notification_emails: [] }]);
});

it('saves the switch of a messenger only when it was turned here: the page may be older than a message to the bot, which opens Telegram again (B-125)', async () => {
    mockProfileRead.mockResolvedValue({ data: { full_name: initialName, phone: null, whatsapp_phone: null, notify_email: false, telegram_id: 7, telegram_verified: true, notify_telegram: false }, error: null });
    await mount();
    const save = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: text('cabinet.profile.save'), exact: true })); }); };
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.name.label'), exact: true }), { target: { value: 'LIVE TEST DRAFT' } });
    await save();
    expect(savedProfiles().at(-1)).not.toHaveProperty('notify_telegram');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Telegram/ }));
    await save();
    expect(savedProfiles().at(-1)).toMatchObject({ full_name: 'LIVE TEST DRAFT', notify_telegram: true });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Telegram/ }));
    await save();
    expect(savedProfiles().at(-1)).toMatchObject({ notify_telegram: false });
    expect(savedProfiles()).toHaveLength(3);
});

it('blocks invalid phone and explicitly resets the local draft', async () => {
    await mount();
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }), { target: { value: '55512' } });
    fireEvent.blur(screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }));
    expect((screen.getByRole('button', { name: text('cabinet.profile.save'), exact: true }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }).getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: text('common.reset'), exact: true }));
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }) as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: text('common.reset'), exact: true })).toBeNull();
    expect(mockProfileRead).toHaveBeenCalledTimes(1);
});

it('does not reload on an ordinary same-language rerender', async () => {
    const view = await mount();
    await act(async () => view.rerender(<ProfileForm />));
    expect(mockProfileRead).toHaveBeenCalledTimes(1);
});

it('loads stored profile again for a new form instance', async () => {
    const first = await mount();
    first.unmount();
    await mount();
    expect(mockProfileRead).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue(initialName)).toBeTruthy();
});

it.each([['ru', 'en'], ['en', 'ky'], ['ky', 'ru']] as const)('preserves drafts and localized validation across %s to %s', async (from, to) => {
    selectLocale(from);
    const view = await mount();
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.name.label'), exact: true }), { target: { value: 'LIVE TEST DRAFT' } });
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }), { target: { value: '55512' } });
    fireEvent.blur(screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }));
    fireEvent.change(screen.getByRole('textbox', { name: text('cabinet.profile.whatsapp.phone.label'), exact: true }), { target: { value: '70034' } });
    selectLocale(to);
    await act(async () => view.rerender(<ProfileForm />));
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.name.label'), exact: true }) as HTMLInputElement).value).toBe('LIVE TEST DRAFT');
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }) as HTMLInputElement).value).toBe('555 12');
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.whatsapp.phone.label'), exact: true }) as HTMLInputElement).value).toBe('700 34');
    expect(screen.getAllByRole('alert').map(element => element.textContent)).toContain(text('phoneField.invalid'));
    expect((screen.getByRole('button', { name: text('cabinet.profile.save'), exact: true }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: text('common.reset'), exact: true }) as HTMLButtonElement).disabled).toBe(false);
    expect(mockProfileRead).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: text('common.reset'), exact: true }));
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.name.label'), exact: true }) as HTMLInputElement).value).toBe(initialName);
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.phone.label'), exact: true }) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('textbox', { name: text('cabinet.profile.whatsapp.phone.label'), exact: true }) as HTMLInputElement).value).toBe('');
    expect(global.fetch).toHaveBeenCalledTimes(1);
});
