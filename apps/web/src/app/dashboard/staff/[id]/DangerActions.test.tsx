/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import DangerActions from './DangerActions';

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});

function answer(ok: boolean, body: unknown) {
    global.fetch = jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 409, json: async () => body }) as unknown as typeof fetch;
}
const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Уволить сотрудника' }));
const confirm = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Уволить' }));

beforeEach(() => push.mockReset());

test('asks first, names the person, and sends nothing until it is confirmed', async () => {
    answer(true, { ok: true });
    render(<DangerActions staffId="s1" staffName="Айжаркын Токтогулова" />);
    ask();
    expect(screen.getByRole('dialog').textContent).toContain('Айжаркын Токтогулова');
    expect(global.fetch).not.toHaveBeenCalled();
    confirm();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/staff?dismissed=1'));
    expect(global.fetch).toHaveBeenCalledWith('/api/staff/s1/dismiss', { method: 'POST' });
});

test('a refusal shows the sentence of the server, not its code', async () => {
    answer(false, { ok: false, error: 'conflict', message: 'У сотрудника есть будущие записи. Отмените их и повторите.' });
    render(<DangerActions staffId="s1" staffName="Айжаркын" />);
    ask();
    confirm();
    expect(await screen.findByText('У сотрудника есть будущие записи. Отмените их и повторите.')).toBeTruthy();
    expect(screen.queryByText('conflict')).toBeNull();
    expect(push).not.toHaveBeenCalled();
});
