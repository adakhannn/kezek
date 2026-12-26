/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { RestoreStaffButton } from './RestoreStaffButton';

import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});

const changed = jest.fn();
const answer = (status: number, body: unknown) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }) as unknown as typeof fetch;
};
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Восстановить' }));

beforeEach(() => {
    changed.mockReset();
    window.addEventListener(PAGES_CHANGED_EVENT, changed);
});
afterEach(() => window.removeEventListener(PAGES_CHANGED_EVENT, changed));

test('restoring is one tap: nothing is lost by it', async () => {
    answer(200, { ok: true });
    render(<RestoreStaffButton id="s1" />);
    press();
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledWith('/api/staff/s1/restore', { method: 'POST' });
});

test('a refusal shows the sentence of the server, not its code', async () => {
    answer(409, { ok: false, error: 'conflict', message: 'Филиал закрыт. Сначала откройте его.' });
    render(<RestoreStaffButton id="s1" />);
    press();
    expect(await screen.findByText('Филиал закрыт. Сначала откройте его.')).toBeTruthy();
    expect(screen.queryByText('conflict')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
});
