/** @jest-environment jsdom */
/** «Помощник» page: an answer with **bold** and "- " lists is shown formatted, never with raw ** markers. */
import { render, screen } from '@testing-library/react';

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
