/** @jest-environment jsdom */
/**
 * The booking draft card of «Помощник» v2: every state the page can show (proposed, a new client's phone, confirming,
 * confirmed with a link, slot taken with «Спросить другое время», expired, cancelled) and the one-line summary.
 */
import { fireEvent, render, screen } from '@testing-library/react';

import { AssistantDraftCard, formatDraftSummary, type DraftCardState } from '@/app/dashboard/assistant/AssistantDraftCard';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const NOW = Date.parse('2026-12-14T03:00:00Z');
const draft = (over: Partial<DraftCardState> = {}, isNew = false): DraftCardState => ({
    id: 'd1',
    expires_at: '2026-12-14T03:30:00Z',
    status: 'proposed',
    summary: {
        client: isNew ? { name: 'Жылдыз', new: true, full_name: 'Жылдыз' } : { name: 'Айгуль Б.', new: false },
        services: [{ name: 'Стрижка', duration_min: 60 }],
        staff_name: 'Азамат',
        branch_name: 'Центр',
        start_at: '2026-12-17T08:00:00Z',
        end_at: '2026-12-17T09:00:00Z',
        tz: 'Asia/Bishkek',
        price_from: 800,
        price_to: 800,
        currency: 'som',
    },
    ...over,
});

function renderCard(state: DraftCardState) {
    const handlers = { onConfirm: jest.fn(), onCancel: jest.fn(), onAskOther: jest.fn() };
    render(<AssistantDraftCard draft={state} {...handlers} now={() => NOW} />);
    return handlers;
}

test('the summary: client, service, master, day and time in the business zone, price', () => {
    const text = formatDraftSummary(draft().summary, 'ru', (key) => (key === 'assistant.draft.som' ? 'сом' : key));
    expect(text).toMatch(/^Айгуль Б\. · Стрижка · Азамат · .*17.* 14:00–15:00 · 800 сом$/);
    const range = formatDraftSummary({ ...draft().summary, price_to: 1200 }, 'ru', () => 'сом');
    expect(range).toMatch(/800–1200 сом$/);
});

test('proposed: «Записать» and «Изменить/Отмена»; the booking is made only by the button', () => {
    const handlers = renderCard(draft());
    expect(screen.getByTestId('assistant-draft').getAttribute('data-status')).toBe('proposed');
    fireEvent.click(screen.getByTestId('assistant-draft-confirm'));
    expect(handlers.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }), null);
    fireEvent.click(screen.getByTestId('assistant-draft-cancel'));
    expect(handlers.onCancel).toHaveBeenCalled();
    expect(screen.queryByTestId('assistant-draft-phone')).toBeNull();
});

test('a new client: the full name (editable, from the model text) and the phone are confirmed on the card', () => {
    const handlers = renderCard(draft({}, true));
    const button = screen.getByTestId('assistant-draft-confirm');
    expect(button).toHaveProperty('disabled', true);
    const name = screen.getByTestId('assistant-draft-name') as HTMLInputElement;
    expect(name.value).toBe('Жылдыз');
    fireEvent.change(screen.getByTestId('assistant-draft-phone'), { target: { value: '12' } });
    fireEvent.click(button);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Введите 9 цифр после +996. Номер другой страны начните с «+».');
    fireEvent.change(screen.getByTestId('assistant-draft-phone'), { target: { value: '0555 123 456' } });
    fireEvent.change(name, { target: { value: 'Жылдыз 1' } });
    fireEvent.click(button);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/буквы/);
    fireEvent.change(name, { target: { value: 'Жылдыз  Осмонова' } });
    fireEvent.click(button);
    expect(handlers.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }), { phone: '+996555123456', name: 'Жылдыз Осмонова' });
});

test('a double click on «Записать» sends one confirm', () => {
    const handlers = renderCard(draft());
    const button = screen.getByTestId('assistant-draft-confirm');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(handlers.onConfirm).toHaveBeenCalledTimes(1);
});

test('a cancel on its way keeps the card and disables the buttons; a failure shows its error line', () => {
    const { unmount } = render(<AssistantDraftCard draft={draft({ pending: true })} onConfirm={jest.fn()} onCancel={jest.fn()} onAskOther={jest.fn()} now={() => NOW} />);
    expect(screen.getByTestId('assistant-draft').getAttribute('data-status')).toBe('proposed');
    expect(screen.getByTestId('assistant-draft-cancel')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('assistant-draft-confirm')).toHaveProperty('disabled', true);
    unmount();
    renderCard(draft({ status: 'error', error: 'Не удалось отменить черновик. Попробуйте ещё раз.' }));
    expect(screen.getByRole('alert').textContent).toMatch(/отменить/);
    expect(screen.getByTestId('assistant-draft-cancel')).toHaveProperty('disabled', false);
});

test('the branch is named only when the business has several', () => {
    const t = (key: string) => (key === 'assistant.draft.som' ? 'сом' : key);
    expect(formatDraftSummary(draft().summary, 'ru', t)).not.toMatch(/Центр/);
    expect(formatDraftSummary({ ...draft().summary, multi_branch: true }, 'ru', t)).toMatch(/Азамат · Центр · /);
});

test('confirming, confirmed with a link to the booking', () => {
    const { unmount } = render(<AssistantDraftCard draft={draft({ status: 'confirming' })} onConfirm={jest.fn()} onCancel={jest.fn()} onAskOther={jest.fn()} now={() => NOW} />);
    expect(screen.getByRole('status').textContent).toBe('Записываю…');
    expect(screen.queryByTestId('assistant-draft-confirm')).toBeNull();
    unmount();
    renderCard(draft({ status: 'confirmed', bookingId: 'b-1' }));
    expect(screen.getByRole('status').textContent).toMatch(/Записано/);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/booking/b-1');
});

test('slot taken: «Спросить другое время»', () => {
    const handlers = renderCard(draft({ status: 'slot_taken' }));
    expect(screen.getByText('Это время уже заняли.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('assistant-draft-ask-other'));
    expect(handlers.onAskOther).toHaveBeenCalled();
    expect(screen.queryByTestId('assistant-draft-confirm')).toBeNull();
});

test('expired (by the clock, without a server answer) and cancelled have no buttons', () => {
    const { unmount } = render(<AssistantDraftCard draft={draft({ expires_at: '2026-12-14T02:59:00Z' })} onConfirm={jest.fn()} onCancel={jest.fn()} onAskOther={jest.fn()} now={() => NOW} />);
    expect(screen.getByTestId('assistant-draft').getAttribute('data-status')).toBe('expired');
    expect(screen.queryByTestId('assistant-draft-confirm')).toBeNull();
    unmount();
    renderCard(draft({ status: 'cancelled' }));
    expect(screen.getByText(/Черновик отменён/)).toBeTruthy();
    expect(screen.queryByTestId('assistant-draft-confirm')).toBeNull();
});
