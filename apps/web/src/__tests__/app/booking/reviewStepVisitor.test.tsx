/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { bookingRu } from '@/app/_components/i18n/dictionaries/booking.ru';
import { ReviewStep, type Visitor } from '@/app/b/[slug]/flow/ReviewStep';

const t = (key: string, fallback?: string) => (bookingRu as Record<string, string>)[key] ?? fallback ?? key;
const onVisitorChange = jest.fn();
const onClientNoteChange = jest.fn();

function renderStep(visitor: Visitor, signedIn = true, [priceFrom, priceTo] = [0, 0], clientNote: string | null = null) {
    return render(
        <ReviewStep
            when="10 декабря, 14:00" services={[]} totalDuration={0} priceFrom={priceFrom} priceTo={priceTo} master={null}
            salonName="Салон" branchName={null} branchAddress={null} canChangeBranch={false} onChange={() => undefined}
            visitor={visitor} onVisitorChange={onVisitorChange} clientNote={clientNote} onClientNoteChange={onClientNoteChange} promotions={[]} signedIn={signedIn} guestNote={null} locale="ru" t={t}
        />,
    );
}

beforeEach(() => jest.clearAllMocks());

test('the client comes by default; «Другой человек» asks the name', () => {
    renderStep(null);
    expect(screen.getByTestId('review-visitor').textContent).toContain('Вы');
    expect(screen.queryByTestId('booking-visitor-name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Записать другого человека' }));
    expect(onVisitorChange).toHaveBeenCalledWith('');
});

test('the name is typed, the error is shown at the field, «Приду я» goes back', () => {
    renderStep({ name: '', error: 'Укажите имя буквами, без цифр' });
    const field = screen.getByLabelText('Имя того, кто придёт');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Укажите имя буквами, без цифр');
    fireEvent.change(field, { target: { value: 'Айша' } });
    expect(onVisitorChange).toHaveBeenLastCalledWith('Айша');
    fireEvent.click(screen.getByRole('button', { name: 'Приду я' }));
    expect(onVisitorChange).toHaveBeenLastCalledWith(null);
});

test('a price range says who names the exact sum; one price does not', () => {
    const range = renderStep(null, true, [500, 800]);
    expect(screen.getByText('500–800 сом')).toBeTruthy();
    expect(screen.getByText('Оплата на месте после визита. Точную сумму назовёт мастер: она зависит от объёма работы.')).toBeTruthy();
    range.unmount();
    renderStep(null, true, [500, 500]);
    expect(screen.getByText('Оплата на месте после визита')).toBeTruthy();
    expect(screen.getByText('Отменить или перенести запись можно до начала визита.')).toBeTruthy();
});

test.each([true, false])('the wish is offered to an account and to a guest (signed in: %s): closed at first, then a field of its own', (signedIn) => {
    const closed = renderStep(null, signedIn);
    expect(screen.getByTestId('review-note').textContent).toContain('Без пожеланий');
    expect(screen.queryByTestId('booking-client-note')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить пожелание' }));
    expect(onClientNoteChange).toHaveBeenLastCalledWith('');
    closed.unmount();
    renderStep(null, signedIn, [0, 0], '');
    const field = screen.getByRole('textbox', { name: 'Пожелание' }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    expect(field.maxLength).toBe(300);
    fireEvent.change(field, { target: { value: 'Длинные волосы' } });
    expect(onClientNoteChange).toHaveBeenLastCalledWith('Длинные волосы');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать пожелание' }));
    expect(onClientNoteChange).toHaveBeenLastCalledWith(null);
});

test('a guest gives the visitor\'s name as their own: no row', () => {
    renderStep(null, false);
    expect(screen.queryByTestId('review-visitor')).toBeNull();
    expect(screen.queryByText('Отменить или перенести запись можно до начала визита.')).toBeNull();
});
