/** @jest-environment jsdom */
/** «Помощник» page: an answer with **bold** and "- " lists is shown formatted, never with raw ** markers. */
import { fireEvent, render, screen } from '@testing-library/react';

import AssistantPageClient from '@/app/dashboard/assistant/AssistantPageClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/dashboard/components/DashboardBizContext', () => ({ useDashboardBizId: () => 'biz-1' }));

test('the assistant answer renders bold and a list; the user message stays plain', async () => {
    window.sessionStorage.setItem('kezek_assistant_chat:biz-1', JSON.stringify([
        { role: 'user', content: 'Кто записан **завтра**?' },
        { role: 'assistant', content: '**Завтра:**\n- 10:00 Айгуль\n- 12:00 Бека' },
    ]));
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({
        ok: true, json: async () => ({ ok: true, enabled: true, used: 1, quota: 10, plan_code: 'start', resets_at: null }),
    }));
    render(<AssistantPageClient />);
    const strong = await screen.findByText('Завтра:');
    expect(strong.tagName).toBe('STRONG');
    const list = screen.getByTestId('assistant-messages').querySelector('ul')!;
    expect(Array.from(list.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['10:00 Айгуль', '12:00 Бека']);
    expect(screen.getByText('Кто записан **завтра**?').tagName).toBe('P');
    expect(screen.getByTestId('assistant-messages').textContent).not.toContain('**Завтра');
});

test('the limit date is the month start in Bishkek, whatever the browser time zone', async () => {
    // 2026-12-31T19:00Z is 1 January 00:00 in Asia/Bishkek; CI runs in UTC, where a browser-zone format said «31 декабря».
    window.sessionStorage.clear();
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({
        ok: true, json: async () => ({ ok: true, enabled: true, used: 10, quota: 10, plan_code: 'start', resets_at: '2026-12-31T19:00:00Z', exhausted_reason: 'quota' }),
    }));
    render(<AssistantPageClient />);
    expect((await screen.findByTestId('assistant-exhausted')).textContent).toContain('Использовано 10 из 10. Лимит обновится 1 января.');
});

const DRAFT = {
    id: 'd1', expires_at: '2099-01-01T00:00:00Z', status: 'proposed',
    summary: {
        client: { name: 'Айгуль', new: false }, services: [{ name: 'Стрижка', duration_min: 60 }], staff_name: 'Азамат', branch_name: 'Центр',
        start_at: '2099-01-01T08:00:00Z', end_at: '2099-01-01T09:00:00Z', tz: 'Asia/Bishkek', price_from: 800, price_to: 800, currency: 'som',
    },
};

describe('another tab switched the business', () => {
    const TEXT = 'Открыт другой бизнес. Обновите экран и повторите.';
    const refusal = { ok: false, status: 409, body: null, json: async () => ({ ok: false, error: 'business_mismatch', message: TEXT }) };
    const quota = { ok: true, status: 200, json: async () => ({ ok: true, enabled: true, used: 1, quota: 10, plan_code: 'start', resets_at: null }) };
    const serve = (answer: (url: string) => unknown) => {
        const fetchMock = jest.fn(async (url: string, _init?: RequestInit) => answer(url));
        (global as unknown as { fetch: unknown }).fetch = fetchMock;
        return fetchMock;
    };
    const everyCallNamesTheBusiness = (fetchMock: ReturnType<typeof serve>) => {
        for (const [, init] of fetchMock.mock.calls) expect((init?.headers as Record<string, string>)['x-kezek-biz-id']).toBe('biz-1');
    };
    beforeEach(() => window.sessionStorage.clear());

    test('the counter: the server text is shown, no numbers of the other business', async () => {
        const fetchMock = serve(() => refusal);
        render(<AssistantPageClient />);
        expect((await screen.findByTestId('assistant-error')).textContent).toContain(TEXT);
        expect(screen.getByTestId('assistant-remaining').textContent).toBe('');
        everyCallNamesTheBusiness(fetchMock);
    });

    test('a question: the text, and the question can be asked again', async () => {
        const fetchMock = serve((url) => (url.endsWith('/chat') ? refusal : quota));
        render(<AssistantPageClient />);
        fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Кто завтра?' } });
        fireEvent.click(screen.getByTestId('assistant-send'));
        expect((await screen.findByTestId('assistant-error')).textContent).toContain(TEXT);
        expect(screen.queryByTestId('assistant-messages')).toBeNull();
        expect(screen.getByText('Повторить')).toBeTruthy();
        expect(fetchMock.mock.calls.some(([url]) => url === '/api/dashboard/assistant/chat')).toBe(true);
        everyCallNamesTheBusiness(fetchMock);
    });

    test.each([['confirm', 'assistant-draft-confirm'], ['cancel', 'assistant-draft-cancel']])('a booking card (%s): refused with the text, not booked', async (action, testId) => {
        window.sessionStorage.setItem('kezek_assistant_chat:biz-1', JSON.stringify([
            { role: 'user', content: 'Запиши' },
            { role: 'assistant', content: 'Проверьте', drafts: [DRAFT] },
        ]));
        const fetchMock = serve((url) => (url.includes('/drafts/') ? refusal : quota));
        render(<AssistantPageClient />);
        fireEvent.click(await screen.findByTestId(testId));
        expect(await screen.findByText(TEXT)).toBeTruthy();
        expect(fetchMock.mock.calls.some(([url]) => url === `/api/dashboard/assistant/drafts/d1/${action}`)).toBe(true);
        everyCallNamesTheBusiness(fetchMock);
    });
});
