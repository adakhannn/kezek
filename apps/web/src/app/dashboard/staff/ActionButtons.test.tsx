/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ActionButtons from './ActionButtons';

const push = jest.fn();
const refresh = jest.fn();

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (_key: string, fallback: string) => fallback }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

function answer(ok: boolean, body: unknown) {
    global.fetch = jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 409, json: async () => body }) as unknown as typeof fetch;
}

beforeEach(() => jest.clearAllMocks());

test('«Уволить» asks first, names the person, and sends nothing until it is confirmed', async () => {
    answer(true, { ok: true });
    const { container } = render(<ActionButtons id="s1" name="Айжаркын Токтогулова" isActive />);

    fireEvent.click(screen.getByRole('button', { name: 'Уволить' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Айжаркын Токтогулова');
    expect(container.contains(dialog)).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();

    const confirm = screen.getAllByRole('button', { name: 'Уволить' }).find((button) => dialog.contains(button));
    fireEvent.click(confirm!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/staff?dismissed=1'));
    expect(global.fetch).toHaveBeenCalledWith('/api/staff/s1/dismiss', { method: 'POST' });
});

test('a refusal shows the sentence of the server, not its code', async () => {
    answer(false, { ok: false, error: 'conflict', message: 'У сотрудника есть будущие записи. Отмените их и повторите.' });
    render(<ActionButtons id="s1" name="Айжаркын" isActive />);

    fireEvent.click(screen.getByRole('button', { name: 'Уволить' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(screen.getAllByRole('button', { name: 'Уволить' }).find((button) => dialog.contains(button))!);

    expect(await screen.findByText('У сотрудника есть будущие записи. Отмените их и повторите.')).toBeTruthy();
    expect(screen.queryByText('conflict')).toBeNull();
    expect(push).not.toHaveBeenCalled();
});

test('restoring stays one tap: nothing is lost by it', async () => {
    answer(true, { ok: true });
    render(<ActionButtons id="s1" name="Айжаркын" isActive={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(global.fetch).toHaveBeenCalledWith('/api/staff/s1/restore', { method: 'POST' });
});
