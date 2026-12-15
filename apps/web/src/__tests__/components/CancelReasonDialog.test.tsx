/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CancelReasonDialog } from '@/components/dashboard/CancelReasonDialog';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const setLanguage = (dictionary: object) => jest.mocked(useLanguage).mockReturnValue({
    locale: 'ru', t: (key: string, fallback?: string) => (dictionary as Record<string, string>)[key] ?? fallback ?? key,
} as ReturnType<typeof useLanguage>);

const onClose = jest.fn();
const onSubmit = jest.fn();
const submitButton = () => screen.getByRole('button', { name: 'Отменить запись' }) as HTMLButtonElement;

beforeEach(() => {
    jest.clearAllMocks();
    setLanguage(ru);
    onSubmit.mockResolvedValue(true);
});

test('one tap on a reason, then the button: nothing can be sent without a reason', async () => {
    render(<CancelReasonDialog open onClose={onClose} onSubmit={onSubmit} />);
    expect(submitButton().disabled).toBe(true);
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByLabelText('Мастер не сможет принять'));
    fireEvent.click(submitButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({ reason_code: 'master_unavailable' });
});

test('«Другое» needs words the client can read; a refused cancellation keeps them', async () => {
    onSubmit.mockResolvedValue(false);
    render(<CancelReasonDialog open onClose={onClose} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByLabelText('Другое'));
    expect(submitButton().disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  нет  ' } });
    expect(submitButton().disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Отключили воду' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ reason_code: 'other', reason_text: 'Отключили воду' }));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Отключили воду');
});

test.each([['ky', ky], ['en', en]])('every word of the dialog is translated to %s', (_locale, dictionary) => {
    setLanguage(dictionary);
    render(<CancelReasonDialog open onClose={onClose} onSubmit={onSubmit} />);
    fireEvent.click(screen.getAllByRole('radio')[4]);
    for (const key of ['title', 'hint', 'master_unavailable', 'client_asked', 'business_closed', 'mistake', 'other', 'otherHint'] as const) {
        expect(dictionary[`booking.cancelReason.${key}`]).not.toBe(ru[`booking.cancelReason.${key}`]);
        expect(document.body.textContent).toContain(dictionary[`booking.cancelReason.${key}`]);
    }
});
