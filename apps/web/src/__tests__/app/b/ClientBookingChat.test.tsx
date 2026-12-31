/** @jest-environment jsdom */
/**
 * «Записаться в чате» on the salon page (docs/assistant/ASSISTANT.md §v3): hidden unless the status check says on (and on
 * any failure), a guest gets the sign-in link, a signed-in client chats, and «Записаться» books through the confirm
 * route with the funnel session header, then shows «Вы записаны» with the booking link.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ClientBookingChat, formatClientDraft, isTelegramUrl, isWhatsAppUrl } from '@/app/b/[slug]/chat/ClientBookingChat';
import { spreadSlots, sseFrame } from '@/lib/assistant/assistantSse';
import { peekHomeChatHandoff, saveHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', setTestLocale(next: string) { current = { ...value, locale: next }; }, t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    let current: typeof value = value;
    return { useLanguage: () => current, setTestLocale: value.setTestLocale };
});
jest.mock('@/lib/funnelEvents', () => ({ FUNNEL_SESSION_HEADER: 'X-Funnel-Session', getSessionId: () => 'sess-1' }));

const SUMMARY = {
    client: { name: null, new: false },
    services: [{ name: 'Стрижка', duration_min: 60 }],
    staff_name: 'Азамат',
    branch_name: 'Центр',
    multi_branch: false,
    start_at: '2026-12-17T08:00:00Z',
    end_at: '2026-12-17T09:00:00Z',
    tz: 'Asia/Bishkek',
    price_from: 800,
    price_to: 800,
    currency: 'som',
};

function sseResponse(frames: string) {
    const { TextEncoder: Encoder } = require('util');
    const chunks = [new Encoder().encode(frames)];
    const body = { getReader: () => ({ read: async () => (chunks.length ? { value: chunks.shift(), done: false } : { value: undefined, done: true }) }) };
    return { ok: true, status: 200, body, json: async () => null } as unknown as Response;
}
const json = (status: number, value: unknown) => ({ ok: status < 400, status, body: null, json: async () => value }) as unknown as Response;

const fetchMock = jest.fn();
const VIEWER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
beforeEach(() => {
    fetchMock.mockReset();
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as unknown as typeof fetch;
    window.sessionStorage.clear();
    if (!('TextDecoder' in global)) Object.assign(global, { TextDecoder: require('util').TextDecoder, TextEncoder: require('util').TextEncoder });
});

test('renders nothing when the salon has the chat off or the check fails', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false, viewer: VIEWER }));
    const { container, unmount } = render(<ClientBookingChat slug="test-2" signedIn />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/public/salons/test-2/assistant', { cache: 'no-store', headers: { 'x-kezek-locale': 'ru' } }));
    expect(container.innerHTML).toBe('');
    unmount();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const second = render(<ClientBookingChat slug="test-2" signedIn />);
    await act(async () => { await Promise.resolve(); });
    expect(second.container.innerHTML).toBe('');
});

test('a guest sees «Войдите, чтобы записаться в чате» with the way back to the salon', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: null }));
    render(<ClientBookingChat slug="test-2" signedIn={false} />);
    const link = await screen.findByTestId('client-chat-sign-in');
    expect(link.textContent).toContain('Войдите, чтобы записаться в чате');
    expect(link.getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent('/b/test-2')}`);
});

test('chat → draft card → «Записаться» books and links the booking', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    expect(screen.getByText('Отвечает ИИ, запись создаётся только после вашего подтверждения.')).toBeTruthy();
    expect(screen.getAllByTestId('client-chat-chip')).toHaveLength(4);

    fetchMock.mockResolvedValueOnce(sseResponse(
        sseFrame({ event: 'tool', data: { name: 'find_free_slots' } })
        + sseFrame({ event: 'tool_result', data: { name: 'find_free_slots', ok: true } })
        + sseFrame({ event: 'delta', data: { text: 'Подготовил запись, проверьте карточку.' } })
        + sseFrame({ event: 'draft', data: { draft_id: 'd1', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY } })
        + sseFrame({ event: 'done', data: {} } as never),
    ));
    fireEvent.click(screen.getAllByTestId('client-chat-chip')[0]);
    expect(await screen.findByText('Подготовил запись, проверьте карточку.')).toBeTruthy();
    const [, chatInit] = fetchMock.mock.calls[1];
    expect(fetchMock.mock.calls[1][0]).toBe('/api/public/salons/test-2/assistant/chat');
    expect(JSON.parse(chatInit.body)).toEqual({ messages: [{ role: 'user', content: 'Свободно сегодня вечером?' }], locale: 'ru' });

    fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-1', already_confirmed: false }));
    fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
    expect((await screen.findByTestId('client-chat-draft-booked')).textContent).toContain('Вы записаны');
    expect(screen.getByTestId('client-chat-draft-link').getAttribute('href')).toBe('/booking/b-1');
    expect(fetchMock.mock.calls[2]).toEqual(['/api/public/salons/test-2/assistant/drafts/d1/confirm', { method: 'POST', headers: { 'X-Funnel-Session': 'sess-1' } }]);
});

test('chat unavailable mid-way: the message and the way back to the usual booking', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    fetchMock.mockResolvedValueOnce(json(503, { ok: false, error: 'client_assistant_unavailable', message: 'x' }));
    fireEvent.click(screen.getAllByTestId('client-chat-chip')[1]);
    expect((await screen.findByTestId('client-chat-error')).textContent).toContain('Чат временно недоступен, запишитесь обычным способом.');
    expect(screen.getByTestId('client-chat-book-usual')).toBeTruthy();
});

test('slot taken on confirm: the card says so', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Хочу завтра' },
        { role: 'assistant', content: 'Вот', drafts: [{ id: 'd2', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }] },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    fetchMock.mockResolvedValueOnce(json(409, { ok: false, error: 'client_assistant_slot_taken' }));
    fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
    expect(await screen.findByText('Это время уже заняли. Попросите чат подобрать другое.')).toBeTruthy();
});

test('nobody was chosen: the booked card names the master who takes the client', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Хочу завтра' },
        { role: 'assistant', content: 'Вот', drafts: [{ id: 'd5', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }] },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    expect(await screen.findByText(/Азамат/)).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-5', already_confirmed: false, staff_name: 'Бакыт' }));
    fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
    expect(await screen.findByTestId('client-chat-draft-booked')).toBeTruthy();
    expect(screen.getByText(/Бакыт/)).toBeTruthy();
    expect(screen.queryByText(/Азамат/)).toBeNull();
});

test('no answer to «Записаться»: never «не удалось записаться»; the same press books the same card', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Хочу завтра' },
        { role: 'assistant', content: 'Вот', drafts: [{ id: 'd6', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }] },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    const gateway = { ok: false, status: 504, body: null, json: async () => { throw new SyntaxError('not JSON'); } } as unknown as Response;
    for (const lost of [() => Promise.reject(new TypeError('Failed to fetch')), () => Promise.resolve(gateway)]) {
        fetchMock.mockImplementationOnce(lost);
        fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
        expect(await screen.findByText(/^Ответ от сервера не пришёл\./)).toBeTruthy();
        expect(screen.queryByText('Не удалось записаться. Попробуйте ещё раз.')).toBeNull();
    }
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-6', already_confirmed: true }));
    fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
    expect(await screen.findByTestId('client-chat-draft-booked')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/drafts/d6/confirm'))).toHaveLength(3);
});

test('an account without a number: the card asks for it and the same draft is booked with it', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Хочу завтра' },
        { role: 'assistant', content: 'Вот', drafts: [{ id: 'd4', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }] },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    expect(screen.queryByTestId('client-chat-draft-phone')).toBeNull();
    fetchMock.mockResolvedValueOnce(json(400, { ok: false, error: 'client_phone_required', message: 'Укажите номер телефона' }));
    fireEvent.click(await screen.findByTestId('client-chat-draft-book'));
    const field = await screen.findByTestId('client-chat-draft-phone');
    const sent = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByTestId('client-chat-draft-book'));
    expect(await screen.findByText('Укажите номер телефона: по нему с вами свяжутся, если что-то изменится.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(sent);
    fireEvent.change(field, { target: { value: '555 123 456' } });
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-4', already_confirmed: false }));
    fireEvent.click(screen.getByTestId('client-chat-draft-book'));
    expect(await screen.findByTestId('client-chat-draft-booked')).toBeTruthy();
    expect(fetchMock.mock.calls.at(-1)).toEqual(['/api/public/salons/test-2/assistant/drafts/d4/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Funnel-Session': 'sess-1' }, body: JSON.stringify({ client_phone: '+996555123456' }),
    }]);
    expect(screen.queryByTestId('client-chat-draft-phone')).toBeNull();
});

test('«Записаться» twice sends one confirm; draft_busy keeps the card confirming and asks again', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Хочу завтра' },
        { role: 'assistant', content: 'Вот', drafts: [{ id: 'd3', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }] },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    fetchMock.mockResolvedValueOnce(json(409, { ok: false, error: 'client_assistant_draft_busy', message: 'Запись уже оформляется' }));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-3', already_confirmed: true }));
    const book = await screen.findByTestId('client-chat-draft-book');
    fireEvent.click(book);
    fireEvent.click(book);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/drafts/d3/confirm'))).toHaveLength(1);
    expect(screen.getByTestId('client-chat-draft-book').textContent).toContain('Записываем');
    expect(screen.queryByText('Запись уже оформляется')).toBeNull();
    expect((await screen.findByTestId('client-chat-draft-booked', undefined, { timeout: 4000 })).textContent).toContain('Вы записаны');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/drafts/d3/confirm'))).toHaveLength(2);
});

test('history is kept per person: another viewer\'s history is removed and never shown', async () => {
    window.sessionStorage.setItem(`kezek.clientChat.${OTHER}.test-2`, JSON.stringify([{ role: 'user', content: 'Чужой вопрос' }]));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.other-salon`, JSON.stringify([{ role: 'user', content: 'Свой вопрос' }]));
    window.sessionStorage.setItem('kezek.clientChat.test-2', JSON.stringify([{ role: 'user', content: 'Старый формат' }]));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    expect(screen.queryByText('Чужой вопрос')).toBeNull();
    expect(screen.queryByText('Старый формат')).toBeNull();
    expect(window.sessionStorage.getItem(`kezek.clientChat.${OTHER}.test-2`)).toBeNull();
    expect(window.sessionStorage.getItem('kezek.clientChat.test-2')).toBeNull();
    expect(window.sessionStorage.getItem(`kezek.clientChat.${VIEWER}.other-salon`)).not.toBeNull();
});

test('signed out (viewer null): every stored chat history is removed', async () => {
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([{ role: 'user', content: 'Свой вопрос' }]));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: null }));
    render(<ClientBookingChat slug="test-2" signedIn={false} />);
    await screen.findByTestId('client-chat-sign-in');
    expect(window.sessionStorage.getItem(`kezek.clientChat.${VIEWER}.test-2`)).toBeNull();
});

test('the monthly limit of this salon: a friendly line and the way to the usual booking', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    fetchMock.mockResolvedValueOnce(json(429, { ok: false, error: 'client_assistant_month_limit', message: 'x' }));
    fireEvent.click(screen.getAllByTestId('client-chat-chip')[1]);
    expect((await screen.findByTestId('client-chat-error')).textContent).toContain('Лимит сообщений в этом чате на месяц исчерпан');
    expect(screen.getByTestId('client-chat-book-usual')).toBeTruthy();
});

test('the summary line: services, master, time range with an en dash, price in som; branch only for several branches', () => {
    const t = (key: string) => ({ 'clientChat.draft.som': 'сом' } as Record<string, string>)[key] ?? key;
    expect(formatClientDraft(SUMMARY, 'ru', t)).toMatch(/^Стрижка · Азамат · .+, 14:00–15:00 · 800 сом$/);
    expect(formatClientDraft({ ...SUMMARY, multi_branch: true }, 'ru', t)).toContain('Азамат · Центр · ');
});

test('the salon\'s answer renders **bold** and "- " lists, never raw markers', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([
        { role: 'user', content: 'Что есть вечером?' },
        { role: 'assistant', content: '**Свободно сегодня:**\n- 18:00 Азамат\n- 19:00 Бека\n\nВыберите время.' },
    ]));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    const strong = await screen.findByText('Свободно сегодня:');
    expect(strong.tagName).toBe('STRONG');
    const chat = strong.closest('[data-testid="chat-text"]')!;
    expect(Array.from(chat.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['18:00 Азамат', '19:00 Бека']);
    expect(chat.textContent).not.toContain('**');
});

describe('the block is there with the page (B-128)', () => {
    const TOKEN = 'ef'.repeat(32);
    const wa = (text: string) => `https://wa.me/996555000111?text=${text}`;
    const tg = (locale: string) => `https://t.me/unit_test_bot?start=kb1_abc234_${locale}`;
    const KNOWN = {
        chat: true, guests: true,
        whatsapp: { ru: wa('ru'), ky: wa('ky'), en: wa('en') }, telegram: { ru: tg('ru'), ky: tg('ky'), en: tg('en') },
    };
    /** The question of the open page, answered when the test says so. */
    const later = () => {
        let answer: (value: Response) => void = () => undefined;
        let fail: (reason: Error) => void = () => undefined;
        fetchMock.mockReturnValueOnce(new Promise<Response>((resolve, reject) => { answer = resolve; fail = reject; }));
        return { answer: (value: Response) => act(async () => { answer(value); }), fail: () => act(async () => { fail(new Error('offline')); }) };
    };

    test('it does not wait for the answer, and nothing in it changes when the answer comes', async () => {
        const question = later();
        const { container } = render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
        const drawn = container.innerHTML;
        expect(screen.getByTestId('client-chat-open')).toBeTruthy();
        expect(screen.getByTestId('client-chat-whatsapp').getAttribute('href')).toBe(wa('ru'));
        expect(screen.getByTestId('client-chat-telegram').getAttribute('href')).toBe(tg('ru'));
        await question.answer(json(200, { ok: true, enabled: true, viewer: VIEWER, whatsapp_url: wa('ru'), telegram_url: tg('ru') }));
        expect(container.innerHTML).toBe(drawn);
    });

    test('the answer decides: switched off since then, the block goes', async () => {
        const question = later();
        const { container } = render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
        await question.answer(json(200, { ok: true, enabled: false, viewer: VIEWER, whatsapp_url: null, telegram_url: null }));
        expect(container.innerHTML).toBe('');
    });

    test.each([
        ['the server could not read it', (question: ReturnType<typeof later>) => question.answer(json(200, { ok: true, enabled: null, viewer: null, whatsapp_url: null, telegram_url: null }))],
        ['the server is down', (question: ReturnType<typeof later>) => question.answer(json(503, { ok: false }))],
        ['no connection', (question: ReturnType<typeof later>) => question.fail()],
    ])('%s: the block stays, and a signed-in client can write', async (_name, end) => {
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
        fireEvent.click(screen.getByTestId('client-chat-open'));
        const chip = () => screen.getAllByTestId('client-chat-chip')[0] as HTMLButtonElement;
        expect(chip().disabled).toBe(true);
        await end(question);
        expect(screen.getByTestId('client-chat-telegram')).toBeTruthy();
        expect(chip().disabled).toBe(false);
        fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Есть 18:00.' } }) + sseFrame({ event: 'done', data: {} } as never)));
        fireEvent.click(chip());
        expect(await screen.findByText('Есть 18:00.')).toBeTruthy();
    });

    test('opened before the answer: the words wait in the field, and the history of this person comes with the answer', async () => {
        window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([{ role: 'user', content: 'Вчерашний вопрос' }]));
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
        fireEvent.click(screen.getByTestId('client-chat-open'));
        fireEvent.change(screen.getByTestId('client-chat-input'), { target: { value: 'Можно завтра?' } });
        const sendButton = () => screen.getByTestId('client-chat-send') as HTMLButtonElement;
        expect(sendButton().disabled).toBe(true);
        fireEvent.keyDown(screen.getByTestId('client-chat-input'), { key: 'Enter' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await question.answer(json(200, { ok: true, enabled: true, viewer: VIEWER }));
        expect(screen.getByText('Вчерашний вопрос')).toBeTruthy();
        expect((screen.getByTestId('client-chat-input') as HTMLTextAreaElement).value).toBe('Можно завтра?');
        expect(sendButton().disabled).toBe(false);
    });

    test('a guest: the same button before the answer and after it, and the key comes with the answer', async () => {
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn={false} known={KNOWN} />);
        const block = () => screen.getByTestId('client-chat-entry').outerHTML;
        const drawn = block();
        fireEvent.click(screen.getByTestId('client-chat-open'));
        expect(screen.getAllByTestId('client-chat-chip').map((chip) => chip.textContent)).not.toContain('Мои записи');
        expect(screen.queryByTestId('client-chat-no-key')).toBeNull();
        await question.answer(json(200, { ok: true, enabled: true, viewer: null, guest_token: TOKEN, whatsapp_url: wa('ru'), telegram_url: tg('ru') }));
        expect(block() === drawn).toBe(true);
        fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Здравствуйте!' } }) + sseFrame({ event: 'done', data: {} } as never)));
        fireEvent.click(screen.getAllByTestId('client-chat-chip')[0]);
        expect(await screen.findByText('Здравствуйте!')).toBeTruthy();
        expect(fetchMock.mock.calls[1][1].headers['X-Kezek-Chat-Guest']).toBe(TOKEN);
    });

    test('a guest who got no key signs in with the same words', async () => {
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn={false} known={KNOWN} />);
        fireEvent.click(screen.getByTestId('client-chat-open'));
        fireEvent.change(screen.getByTestId('client-chat-input'), { target: { value: 'Стрижка завтра' } });
        await question.fail();
        const link = screen.getByTestId('client-chat-no-key');
        expect(link.getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent('/b/test-2')}`);
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);
        expect(JSON.parse(window.sessionStorage.getItem('kezek.chatGuestResume') ?? '{}')).toMatchObject({ slug: 'test-2', question: 'Стрижка завтра' });
        // The page below the dialog says the same.
        expect(screen.getByTestId('client-chat-sign-in')).toBeTruthy();
    });

    test('opened before the answer, and the chat has been switched off since: a guest is told so, not asked to sign in', async () => {
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn={false} known={KNOWN} />);
        fireEvent.click(screen.getByTestId('client-chat-open'));
        await question.answer(json(200, { ok: true, enabled: false, viewer: null, guest_token: null }));
        expect(screen.getByTestId('client-chat-error').textContent).toContain('Чат временно недоступен, запишитесь обычным способом.');
        expect(screen.queryByTestId('client-chat-no-key')).toBeNull();
        fireEvent.click(screen.getByTestId('client-chat-book-usual'));
        await waitFor(() => expect(screen.queryByTestId('client-chat-log')).toBeNull());
    });

    describe('an answer without a word about who is looking forgets nothing', () => {
        const UNREAD = { ok: true, enabled: null, viewer: null, guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: null };
        const TALK = JSON.stringify([{ role: 'user', content: 'Стрижка завтра?' }, { role: 'assistant', content: 'Есть 17:00.' }]);
        const OWN = `kezek.clientChat.${VIEWER}.test-2`;
        const ends: Array<[string, (question: ReturnType<typeof later>) => Promise<void>]> = [
            ['the server could not read it', (question) => question.answer(json(200, UNREAD))],
            ['the server is down', (question) => question.answer(json(503, { ok: false }))],
            ['no connection', (question) => question.fail()],
        ];

        test.each(ends)('%s: a guest goes on with the conversation and the key of this tab', async (_name, end) => {
            window.sessionStorage.setItem('kezek.chatGuest', TOKEN);
            window.sessionStorage.setItem('kezek.clientChat.guest.test-2', TALK);
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn={false} known={KNOWN} />);
            await end(question);
            fireEvent.click(screen.getByTestId('client-chat-open'));
            expect(screen.getByText('Есть 17:00.')).toBeTruthy();
            expect(screen.queryByTestId('client-chat-no-key')).toBeNull();
            fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Готовлю запись.' } }) + sseFrame({ event: 'done', data: {} } as never)));
            fireEvent.change(screen.getByTestId('client-chat-input'), { target: { value: 'Запишите' } });
            fireEvent.click(screen.getByTestId('client-chat-send'));
            expect(await screen.findByText('Готовлю запись.')).toBeTruthy();
            expect(fetchMock.mock.calls[1][1].headers['X-Kezek-Chat-Guest']).toBe(TOKEN);
        });

        test.each([
            ...ends,
            ['the server did not recognise them', (question: ReturnType<typeof later>) => question.answer(json(200, { ok: true, enabled: true, viewer: null, guest_token: TOKEN }))] as const,
        ])('%s: the conversation of a signed-in client waits for the next answer', async (_name, end) => {
            window.sessionStorage.setItem(OWN, TALK);
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            await end(question);
            expect(window.sessionStorage.getItem(OWN)).toBe(TALK);
        });

        test('the chat could not be read, the client was: their conversation is there', async () => {
            window.sessionStorage.setItem(OWN, TALK);
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            await question.answer(json(200, { ...UNREAD, viewer: VIEWER }));
            fireEvent.click(screen.getByTestId('client-chat-open'));
            expect(screen.getByText('Есть 17:00.')).toBeTruthy();
        });

        test.each([['a guest', false], ['a signed-in client', true]] as const)('%s switches the language at such a moment: the open conversation stays on the screen', async (_name, signedIn) => {
            const { setTestLocale } = jest.requireMock('@/app/_components/i18n/LanguageProvider') as { setTestLocale: (locale: string) => void };
            window.sessionStorage.setItem(signedIn ? OWN : 'kezek.clientChat.guest.test-2', TALK);
            const who = signedIn ? { viewer: VIEWER, guest_token: null } : { viewer: null, guest_token: TOKEN };
            let answer: object = { ok: true, enabled: true, ...who, staff_chat: { enabled: true, open: false } };
            const address = '/api/public/salons/test-2/assistant';
            fetchMock.mockImplementation(async (url: string) => json(200, url === address ? answer : { ok: true, thread: null }));
            const view = render(<ClientBookingChat slug="test-2" signedIn={signedIn} known={KNOWN} />);
            fireEvent.click(screen.getByTestId('client-chat-open'));
            expect(await screen.findByText('Есть 17:00.')).toBeTruthy();
            const person = signedIn ? 'client-chat-staff' : 'client-chat-staff-sign-in';
            expect(screen.getByTestId(person)).toBeTruthy();
            try {
                answer = UNREAD;
                setTestLocale('ky');
                await act(async () => { view.rerender(<ClientBookingChat slug="test-2" signedIn={signedIn} known={KNOWN} />); });
                expect(fetchMock.mock.calls.filter(([url]) => url === address)).toHaveLength(2);
                expect(screen.getByText('Есть 17:00.')).toBeTruthy();
                expect(screen.getByTestId(person)).toBeTruthy();
            } finally {
                setTestLocale('ru');
            }
        });

        test('a request brought from the home page is sent all the same', async () => {
            saveHomeChatHandoff('test-2', 'Стрижка завтра вечером');
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Есть 18:00.' } }) + sseFrame({ event: 'done', data: {} } as never)));
            await question.answer(json(503, { ok: false }));
            expect(await screen.findByText('Есть 18:00.')).toBeTruthy();
            expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages).toEqual([{ role: 'user', content: 'Стрижка завтра вечером' }]);
            expect(peekHomeChatHandoff('test-2')).toBeNull();
        });
    });

    test('drawn for a signed-in client whose session is over: the message is refused, and the same words go on after signing in', async () => {
        saveHomeChatHandoff('test-2', 'Стрижка завтра вечером');
        const question = later();
        render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
        fetchMock.mockResolvedValueOnce(json(401, { ok: false, error: 'auth', message: 'Войдите, чтобы записаться в чате.' }));
        await question.answer(json(200, { ok: true, enabled: true, viewer: null, guest_token: TOKEN }));
        const link = await screen.findByTestId('client-chat-limit-sign-in');
        expect(screen.getByTestId('client-chat-error').textContent).toContain('Войдите, чтобы записаться в чате.');
        expect(screen.queryByTestId('client-chat-retry')).toBeNull();
        expect(link.getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent('/b/test-2')}`);
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);
        expect(JSON.parse(window.sessionStorage.getItem('kezek.chatGuestResume') ?? '{}')).toMatchObject({ slug: 'test-2', question: 'Стрижка завтра вечером' });
    });

    describe('the session is over in the middle of a conversation', () => {
        const ANSWER = 'Вы записаны на понедельник.';
        const kept = () => Object.keys(window.sessionStorage).map((key) => window.sessionStorage.getItem(key)).join('\n');
        const field = () => screen.getByTestId('client-chat-input') as HTMLTextAreaElement;
        /** The next message is refused, and the way to sign in is taken. */
        const refused = async () => {
            fetchMock.mockResolvedValueOnce(json(401, { ok: false, error: 'auth', message: 'Войдите, чтобы записаться в чате.' }));
            fireEvent.change(field(), { target: { value: 'Перенесите на вторник' } });
            fireEvent.click(screen.getByTestId('client-chat-send'));
            const link = await screen.findByTestId('client-chat-limit-sign-in');
            link.addEventListener('click', (event) => event.preventDefault());
            fireEvent.click(link);
        };

        test.each([
            ['the same client signs in: it goes on', VIEWER, 'test-2'],
            ['somebody else signs in: they see nothing of it', OTHER, 'test-2'],
            ['somebody else signs in and opens another place: nothing of it is left in the tab', OTHER, 'other-salon'],
        ])('%s', async (_name, next, place) => {
            window.sessionStorage.setItem(`kezek.clientChat.${VIEWER}.test-2`, JSON.stringify([{ role: 'user', content: 'Мои записи' }, { role: 'assistant', content: ANSWER }]));
            const first = later();
            const { unmount } = render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            await first.answer(json(200, { ok: true, enabled: true, viewer: VIEWER }));
            fireEvent.click(screen.getByTestId('client-chat-open'));
            expect(screen.getByText(ANSWER)).toBeTruthy();
            await refused();
            unmount();

            const second = later();
            render(<ClientBookingChat slug={place} signedIn known={KNOWN} />);
            await second.answer(json(200, { ok: true, enabled: true, viewer: next }));
            if (next === VIEWER) {
                expect(screen.getByText(ANSWER)).toBeTruthy();
                expect(field().value).toBe('Перенесите на вторник');
                return;
            }
            expect(screen.queryByTestId('client-chat-log')).toBeNull();
            fireEvent.click(screen.getByTestId('client-chat-open'));
            expect(screen.queryByText(ANSWER)).toBeNull();
            expect(field().value).toBe('');
            expect(kept()).not.toMatch(/понедельник|вторник/);
        });

        test('no answer has named the client: only the words go along', async () => {
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            await question.fail();
            fireEvent.click(screen.getByTestId('client-chat-open'));
            fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: ANSWER } }) + sseFrame({ event: 'done', data: {} } as never)));
            fireEvent.change(field(), { target: { value: 'Мои записи' } });
            fireEvent.click(screen.getByTestId('client-chat-send'));
            expect(await screen.findByText(ANSWER)).toBeTruthy();
            await refused();
            expect(JSON.parse(window.sessionStorage.getItem('kezek.chatGuestResume') ?? '{}')).toMatchObject({ messages: [], question: 'Перенесите на вторник', viewer: null });
        });
    });

    test('guests may not write there: the way to sign in from the beginning', () => {
        later();
        render(<ClientBookingChat slug="test-2" signedIn={false} known={{ ...KNOWN, guests: false }} />);
        expect(screen.getByTestId('client-chat-sign-in')).toBeTruthy();
        expect(screen.queryByTestId('client-chat-open')).toBeNull();
    });

    test('words brought from the home page wait for the answer: the page neither scrolls nor asks to sign in before it', async () => {
        saveHomeChatHandoff('test-2', 'Стрижка завтра вечером');
        const scrolled = jest.fn();
        Element.prototype.scrollIntoView = scrolled;
        try {
            const question = later();
            render(<ClientBookingChat slug="test-2" signedIn known={KNOWN} />);
            expect(scrolled).not.toHaveBeenCalled();
            expect(peekHomeChatHandoff('test-2')).toBe('Стрижка завтра вечером');
            fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Есть 18:00.' } }) + sseFrame({ event: 'done', data: {} } as never)));
            await question.answer(json(200, { ok: true, enabled: true, viewer: VIEWER }));
            expect(await screen.findByText('Есть 18:00.')).toBeTruthy();
            expect(peekHomeChatHandoff('test-2')).toBeNull();
        } finally {
            delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
        }
    });
});

describe('«Записаться через WhatsApp»', () => {
    const URL_OK = 'https://wa.me/996555000111?text=%D0%97%D0%B0%D0%BF%D0%B8%D1%81%D1%8C%20%23k-abc234';

    test('next to the chat when the salon has both; opens WhatsApp in a new tab', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER, whatsapp_url: URL_OK }));
        render(<ClientBookingChat slug="test-2" signedIn />);
        const link = await screen.findByTestId('client-chat-whatsapp');
        expect(link.textContent).toBe('Записаться через WhatsApp');
        expect(link.getAttribute('href')).toBe(URL_OK);
        expect(link.getAttribute('target')).toBe('_blank');
        expect(screen.getByTestId('client-chat-open')).toBeTruthy();
    });

    test('a language switch on the open page asks for the link in the new language', async () => {
        const { setTestLocale } = jest.requireMock('@/app/_components/i18n/LanguageProvider') as { setTestLocale: (locale: string) => void };
        const KY = `https://wa.me/996770574029?text=${encodeURIComponent('«Test» салонуна жазылуу #k-abcdef')}`;
        fetchMock.mockImplementation(async (_url: string, init: { headers: Record<string, string> }) =>
            json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: init.headers['x-kezek-locale'] === 'ky' ? KY : URL_OK }));
        const view = render(<ClientBookingChat slug="test-2" signedIn={false} />);
        expect((await screen.findByTestId('client-chat-whatsapp')).getAttribute('href')).toBe(URL_OK);
        try {
            setTestLocale('ky');
            view.rerender(<ClientBookingChat slug="test-2" signedIn={false} />);
            await waitFor(() => expect(screen.getByTestId('client-chat-whatsapp').getAttribute('href')).toBe(KY));
        } finally {
            setTestLocale('ru');
        }
    });

    test('WhatsApp only (the site chat off): the card offers just WhatsApp, also to a guest', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: URL_OK }));
        render(<ClientBookingChat slug="test-2" signedIn={false} />);
        expect((await screen.findByTestId('client-chat-entry')).textContent).toContain('Записаться через WhatsApp');
        expect(screen.queryByTestId('client-chat-sign-in')).toBeNull();
        expect(screen.queryByTestId('client-chat-open')).toBeNull();
    });

    const TG = 'https://t.me/kezek_auth_bot?start=kb1_abc234_ru';

    test('both messengers: the chat stays the main button, short buttons in one line below', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER, whatsapp_url: URL_OK, telegram_url: TG }));
        render(<ClientBookingChat slug="test-2" signedIn />);
        const line = await screen.findByTestId('client-chat-messengers');
        expect(line.textContent).toBe('Или в мессенджере:WhatsAppTelegram');
        const telegram = screen.getByTestId('client-chat-telegram');
        expect(telegram.getAttribute('href')).toBe(TG);
        expect(telegram.getAttribute('aria-label')).toBe('Записаться через Telegram');
        expect(line.contains(screen.getByTestId('client-chat-open'))).toBe(false);
    });

    test('Telegram only: its full label, next to the chat or alone', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER, whatsapp_url: null, telegram_url: TG }));
        const view = render(<ClientBookingChat slug="test-2" signedIn />);
        expect((await screen.findByTestId('client-chat-telegram')).textContent).toBe('Записаться через Telegram');
        expect(screen.queryByTestId('client-chat-messengers')).toBeNull();
        view.unmount();
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: null, telegram_url: TG }));
        render(<ClientBookingChat slug="test-2" signedIn={false} />);
        expect((await screen.findByTestId('client-chat-entry')).textContent).toContain('Напишите нашему боту в Telegram');
    });

    test('both messengers without the chat: one heading, two buttons', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: URL_OK, telegram_url: TG }));
        render(<ClientBookingChat slug="test-2" signedIn={false} />);
        expect((await screen.findByTestId('client-chat-entry')).textContent).toContain('Записаться в мессенджере');
        expect(screen.getByTestId('client-chat-whatsapp').textContent).toBe('WhatsApp');
        expect(screen.queryByTestId('client-chat-sign-in')).toBeNull();
    });

    test('a language switch on the open page asks for the Telegram link in the new language too', async () => {
        const { setTestLocale } = jest.requireMock('@/app/_components/i18n/LanguageProvider') as { setTestLocale: (locale: string) => void };
        fetchMock.mockImplementation(async (_url: string, init: { headers: Record<string, string> }) =>
            json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: null, telegram_url: TG.replace(/_ru$/, `_${init.headers['x-kezek-locale']}`) }));
        const view = render(<ClientBookingChat slug="test-2" signedIn={false} />);
        expect((await screen.findByTestId('client-chat-telegram')).getAttribute('href')).toBe(TG);
        try {
            for (const locale of ['ky', 'en']) {
                setTestLocale(locale);
                view.rerender(<ClientBookingChat slug="test-2" signedIn={false} />);
                await waitFor(() => expect(screen.getByTestId('client-chat-telegram').getAttribute('href')).toBe(TG.replace(/_ru$/, `_${locale}`)));
            }
        } finally {
            setTestLocale('ru');
        }
    });

    test('only a bot link with a business code counts as a Telegram link', () => {
        expect(isTelegramUrl(TG)).toBe(true);
        for (const bad of ['https://t.me/kezek_auth_bot', 'https://t.me/kezek_auth_bot?start=km1_abc', 'https://t.me.evil.example/b?start=kb1_abc234_ru',
            'https://t.me/kezek_auth_bot?start=kb1_abc234_ru&x=1', 'tg://resolve?domain=x', 'javascript:alert(1)', null]) expect(isTelegramUrl(bad)).toBe(false);
    });

    test('anything but a wa.me link is ignored: no button', async () => {
        expect(isWhatsAppUrl(URL_OK)).toBe(true);
        for (const bad of ['https://evil.example/?text=x', 'javascript:alert(1)', 'https://wa.me/0123?text=x', null, 42]) expect(isWhatsAppUrl(bad)).toBe(false);
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false, viewer: null, whatsapp_url: 'https://evil.example/?text=x' }));
        const { container } = render(<ClientBookingChat slug="test-2" signedIn />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        await act(async () => { await Promise.resolve(); });
        expect(container.innerHTML).toBe('');
    });
});

test('the buttons are spread over the times of every search', () => {
    const at = (hour: number) => `2026-12-21T${String(hour).padStart(2, '0')}:00:00Z`;
    const afternoon = [6, 7, 8, 9, 10].map(at);
    expect(spreadSlots([...afternoon, ...[3, 4, 5, 6].map(at)], 6)).toEqual([3, 4, 6, 7, 9, 10].map(at));
    expect(spreadSlots([at(5), at(4), at(5)], 6)).toEqual([at(4), at(5)]);
});

test('found times are buttons under the last answer; a tap asks for that time, a draft card replaces them', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    const slots = sseFrame({ event: 'slots', data: { tz: 'Asia/Bishkek', starts: ['2026-12-21T04:00:00Z', '2026-12-21T05:30:00Z'] } });
    fetchMock.mockResolvedValueOnce(sseResponse(slots + sseFrame({ event: 'delta', data: { text: 'Есть время завтра.' } }) + sseFrame({ event: 'done', data: {} } as never)));
    fireEvent.click(screen.getAllByTestId('client-chat-chip')[3]);
    const buttons = await screen.findAllByTestId('client-chat-slot');
    expect(buttons.map((button) => button.textContent)).toEqual([expect.stringMatching(/21 дек.*10:00$/), expect.stringMatching(/11:30$/)]);
    fetchMock.mockResolvedValueOnce(sseResponse(slots + sseFrame({ event: 'delta', data: { text: 'Проверьте карточку.' } })
        + sseFrame({ event: 'draft', data: { draft_id: 'd2', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY } }) + sseFrame({ event: 'done', data: {} } as never)));
    fireEvent.click(buttons[0]);
    expect(await screen.findByTestId('client-chat-draft')).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).messages.at(-1).content).toMatch(/^Запишите меня: .*10:00$/);
    expect(screen.queryByTestId('client-chat-slot')).toBeNull();
});

test('the words written on the home page open the chat and are sent once; a guest is asked to sign in first', async () => {
    saveHomeChatHandoff('test-2', 'Стрижка завтра $& вечером');
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: null }));
    const guest = render(<ClientBookingChat slug="test-2" signedIn={false} />);
    expect((await screen.findByTestId('client-chat-handoff')).textContent).toContain('«Стрижка завтра $& вечером»');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(peekHomeChatHandoff('test-2')).toBe('Стрижка завтра $& вечером');
    guest.unmount();

    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'delta', data: { text: 'Есть 18:00.' } }) + sseFrame({ event: 'done', data: {} } as never)));
    render(<ClientBookingChat slug="test-2" signedIn />);
    expect(await screen.findByText('Есть 18:00.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).messages).toEqual([{ role: 'user', content: 'Стрижка завтра $& вечером' }]);
    expect(peekHomeChatHandoff('test-2')).toBeNull();
});

describe('a visitor without an account', () => {
    const TOKEN = 'cd'.repeat(32);
    const draftFrames = sseFrame({ event: 'delta', data: { text: 'Проверьте карточку.' } })
        + sseFrame({ event: 'draft', data: { draft_id: 'd9', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY } }) + sseFrame({ event: 'done', data: {} } as never);

    test('chats without signing in; «Войти и записаться» carries the card through the sign-in', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: null, guest_token: TOKEN }));
        const { unmount } = render(<ClientBookingChat slug="test-2" signedIn={false} />);
        fireEvent.click(await screen.findByTestId('client-chat-open'));
        expect(screen.getAllByTestId('client-chat-chip').map((chip) => chip.textContent)).not.toContain('Мои записи');
        fetchMock.mockResolvedValueOnce(sseResponse(draftFrames));
        fireEvent.click(screen.getAllByTestId('client-chat-chip')[0]);
        const link = await screen.findByTestId('client-chat-draft-sign-in');
        expect(fetchMock.mock.calls[1][1].headers['X-Kezek-Chat-Guest']).toBe(TOKEN);
        expect(link.textContent).toBe('Войти и записаться');
        expect(link.getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent('/b/test-2')}`);
        expect(screen.queryByTestId('client-chat-draft-book')).toBeNull();
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);
        unmount();

        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER, guest_token: null }));
        render(<ClientBookingChat slug="test-2" signedIn />);
        expect((await screen.findByTestId('client-chat-signed-in')).textContent).toContain('Вы вошли');
        expect(window.sessionStorage.getItem('kezek.clientChat.guest.test-2')).toBeNull();
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, booking_id: 'b-9' }));
        fireEvent.click(screen.getByTestId('client-chat-draft-book'));
        expect(await screen.findByTestId('client-chat-draft-booked')).toBeTruthy();
        expect(fetchMock.mock.calls.at(-1)?.[1].headers).toEqual({ 'X-Funnel-Session': 'sess-1', 'X-Kezek-Chat-Guest': TOKEN });
        expect(screen.queryByTestId('client-chat-signed-in')).toBeNull();
    });

    test('signing in some other way carries nothing over', async () => {
        window.sessionStorage.setItem('kezek.clientChat.guest.test-2', JSON.stringify([{ role: 'user', content: 'чужое' }]));
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
        render(<ClientBookingChat slug="test-2" signedIn />);
        fireEvent.click(await screen.findByTestId('client-chat-open'));
        expect(screen.queryByText('чужое')).toBeNull();
        expect(window.sessionStorage.getItem('kezek.clientChat.guest.test-2')).toBeNull();
    });

    test('out of guest messages: signing in goes on with the same words', async () => {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: null, guest_token: TOKEN }));
        render(<ClientBookingChat slug="test-2" signedIn={false} />);
        fireEvent.click(await screen.findByTestId('client-chat-open'));
        fetchMock.mockResolvedValueOnce(json(429, { ok: false, error: 'client_assistant_guest_limit', message: 'Войдите, чтобы продолжить разговор в чате.' }));
        fireEvent.click(screen.getAllByTestId('client-chat-chip')[0]);
        const link = await screen.findByTestId('client-chat-limit-sign-in');
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);
        expect(JSON.parse(window.sessionStorage.getItem('kezek.chatGuestResume') ?? '{}')).toMatchObject({ slug: 'test-2', question: 'Свободно сегодня вечером?' });
    });
});

test('the client\'s own bookings are links under the answer, where they cancel or move them', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true, viewer: VIEWER }));
    render(<ClientBookingChat slug="test-2" signedIn />);
    fireEvent.click(await screen.findByTestId('client-chat-open'));
    fetchMock.mockResolvedValueOnce(sseResponse(sseFrame({ event: 'bookings', data: { tz: 'Asia/Bishkek', items: [{ id: 'b-1', start: '2026-12-21T05:00:00Z' }] } })
        + sseFrame({ event: 'delta', data: { text: 'Вы записаны на понедельник.' } }) + sseFrame({ event: 'done', data: {} } as never)));
    fireEvent.click(screen.getAllByTestId('client-chat-chip')[0]);
    const link = await screen.findByTestId('client-chat-booking');
    expect(link.getAttribute('href')).toBe('/booking/b-1');
    expect(link.textContent).toMatch(/^Открыть: .*11:00$/);
});

describe('«Позвать сотрудника» (§v7)', () => {
    const at = '2026-12-20T06:00:00Z';
    const line = (id: number, author: string, text: string, before_call = false) => ({ id, author, text, at, before_call });
    let thread: { id: string; status: string; unread: boolean; messages: unknown[] } | null;
    let open: boolean;
    const bodies: Array<[string, unknown]> = [];
    beforeEach(() => {
        thread = null;
        open = false;
        bodies.length = 0;
        fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path.endsWith('/assistant')) return json(200, { ok: true, enabled: true, viewer: VIEWER, staff_chat: { enabled: true, open } });
            if (init?.method === 'POST') {
                const body = JSON.parse(String(init.body)) as { text?: string };
                bodies.push([path.split('/assistant/')[1], body]);
                if (path.endsWith('/staff')) thread = { id: 't1', status: 'open', unread: false, messages: [line(1, 'client', body.text ?? '')] };
                if (path.endsWith('/messages')) thread = { ...thread!, messages: [...thread!.messages, line(2, 'client', body.text ?? '')] };
                if (path.endsWith('/close')) { thread = { ...thread!, status: 'closed' }; return json(200, { ok: true, thread: null }); }
                if (path.endsWith('/chat')) return sseResponse(sseFrame({ event: 'delta', data: { text: 'Ответ бота' } }) + sseFrame({ event: 'done', data: {} } as never));
            }
            return json(200, { ok: true, thread });
        });
    });
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    test('call after a confirmation, write to the person, go back to the bot with the talk in its history', async () => {
        render(<ClientBookingChat slug="test-2" signedIn />);
        fireEvent.click(await screen.findByTestId('client-chat-open'));
        fireEvent.click(await screen.findByTestId('client-chat-staff'));
        expect(bodies).toEqual([]);
        fireEvent.click(screen.getByTestId('client-chat-staff-call'));
        expect((await screen.findByTestId('client-chat-staff-status')).textContent).toContain('Сообщение передано');
        expect(bodies).toEqual([['staff', { text: 'Здравствуйте! Нужна помощь сотрудника.', history: [] }]]);

        fireEvent.change(screen.getByTestId('client-chat-input'), { target: { value: 'Вы там?' } });
        fireEvent.click(screen.getByTestId('client-chat-send'));
        expect(await screen.findByText('Вы там?', { selector: 'p' })).toBeTruthy();
        expect(bodies[1]).toEqual(['staff/messages', { text: 'Вы там?' }]);

        fireEvent.click(screen.getByTestId('client-chat-staff-back'));
        await waitFor(() => expect(screen.queryByTestId('client-chat-staff-status')).toBeNull());
        fireEvent.change(screen.getByTestId('client-chat-input'), { target: { value: 'Сколько стоит?' } });
        fireEvent.click(screen.getByTestId('client-chat-send'));
        expect(await screen.findByText('Ответ бота')).toBeTruthy();
        expect(bodies.at(-1)).toEqual(['chat', {
            messages: [{ role: 'user', content: 'Здравствуйте! Нужна помощь сотрудника.\nВы там?' }, { role: 'user', content: 'Сколько стоит?' }], locale: 'ru', staff_button: true,
        }]);
    });

    test.each([
        ['says nothing about the talk', { staff_chat: null }],
        ['does not name the client', { viewer: null }],
        ['could not be read', { enabled: null, viewer: null, staff_chat: null }],
    ])('the language is switched and the next answer %s: the open talk goes on (B-131)', async (_name, unread) => {
        const { setTestLocale } = jest.requireMock('@/app/_components/i18n/LanguageProvider') as { setTestLocale: (locale: string) => void };
        const usual = fetchMock.getMockImplementation()!;
        let asked = 0;
        fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
            if (!path.endsWith('/assistant')) return usual(path, init);
            asked += 1;
            return json(200, { ok: true, enabled: true, viewer: VIEWER, staff_chat: { enabled: true, open: asked === 1 }, ...(asked === 1 ? {} : unread) });
        });
        const view = render(<ClientBookingChat slug="test-2" signedIn />);
        expect(await screen.findByText('У вас открыт разговор с сотрудником.')).toBeTruthy();
        try {
            setTestLocale('ky');
            await act(async () => { view.rerender(<ClientBookingChat slug="test-2" signedIn />); });
            expect(asked).toBe(2);
            expect(screen.getByText('У вас открыт разговор с сотрудником.')).toBeTruthy();
        } finally {
            setTestLocale('ru');
        }
    });

    test('the notice opens the answer; an ended conversation takes no more messages', async () => {
        open = true;
        thread = { id: 't1', status: 'closed', unread: true, messages: [line(1, 'client', 'Вопрос'), line(2, 'staff', 'Ответ человека')] };
        window.history.replaceState(null, '', '/b/test-2?chat=staff');
        render(<ClientBookingChat slug="test-2" signedIn />);
        expect(await screen.findByText('Ответ человека')).toBeTruthy();
        expect(screen.getByTestId('client-chat-staff-status').textContent).toContain('завершён');
        expect((screen.getByTestId('client-chat-input') as HTMLTextAreaElement).disabled).toBe(true);
    });
});
