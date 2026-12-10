/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { financeRu } from '@/app/_components/i18n/dictionaries/finance.ru';
import { ClientEditForm } from '@/app/staff/finance/components/ClientEditForm';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback: string) => financeRu[key as keyof typeof financeRu] ?? fallback }),
}));

const booking = { id: 'booking-1', client_name: 'Айгуль', client_phone: null, start_at: '2026-12-05T06:00:00Z', services: { name_ru: 'Стрижка' } };
const other = { ...booking, id: 'booking-2', client_name: 'Бермет' };
const renderForm = (item: Record<string, unknown>, onUpdate = jest.fn()) => {
    const line = { clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 500, consumablesAmount: 0, ...item };
    render(<ClientEditForm item={line} idx={0} allItems={[line]} bookings={[booking, other]} serviceOptions={[]} isOpen isReadOnly={false} onUpdate={onUpdate} onCollapse={jest.fn()} />);
    return onUpdate;
};

test('a saved booking row keeps its booking: the select is locked and says why', () => {
    renderForm({ id: 'item-1', bookingId: 'booking-1' });
    expect((screen.getByDisplayValue(/Айгуль - Стрижка/) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(financeRu['finance.bookingLocked'])).toBeTruthy();
});

test('a new row may still pick or change its booking', () => {
    renderForm({ bookingId: 'booking-1' });
    expect((screen.getByDisplayValue(/Айгуль - Стрижка/) as HTMLSelectElement).disabled).toBe(false);
    expect(screen.queryByText(financeRu['finance.bookingLocked'])).toBeNull();
});

test('payment method and tip are edited on the line; a package line is read-only', () => {
    const onUpdate = renderForm({ id: 'item-1', bookingId: null, paymentMethod: 'cash' });
    fireEvent.change(screen.getByLabelText(financeRu['finance.payment.method']), { target: { value: 'card' } });
    expect(onUpdate).toHaveBeenLastCalledWith(0, expect.objectContaining({ paymentMethod: 'card' }));
    fireEvent.change(screen.getByLabelText(new RegExp(financeRu['finance.tips'])), { target: { value: '150' } });
    expect(onUpdate).toHaveBeenLastCalledWith(0, expect.objectContaining({ tipAmount: 150 }));
});

test('a package line shows the method and the salon-paid discount without a select', () => {
    renderForm({ id: 'item-2', bookingId: 'booking-1', paymentMethod: 'package', discountAmount: 600, serviceAmount: 0 });
    expect(screen.getByText(financeRu['finance.payment.package'])).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: financeRu['finance.payment.method'] })).toBeNull();
    expect(screen.getByText(/Скидка по акции: 600 сом/)).toBeTruthy();
});

test('a card discount says «Скидка по карте», a promotion one «Скидка по акции» (R11)', () => {
    renderForm({ id: 'item-3', bookingId: 'booking-1', paymentMethod: 'cash', discountAmount: 562.5, discountSource: 'package' });
    expect(screen.getByTestId('shift-item-discount').textContent).toMatch(/^Скидка по карте: 562,5/);
});

test('a promotion discount keeps its label, and only an unsaved booking line says the benefit comes on save (R11)', () => {
    renderForm({ id: 'item-4', bookingId: 'booking-1', discountAmount: 300, discountSource: 'promotion' });
    expect(screen.getByTestId('shift-item-discount').textContent).toMatch(/^Скидка по акции: 300/);
    expect(screen.queryByTestId('shift-item-benefit-on-save')).toBeNull();
});

test('a new booking line explains that a promotion or card discount is computed on save (R11)', () => {
    renderForm({ bookingId: 'booking-1' });
    expect(screen.getByTestId('shift-item-benefit-on-save').textContent).toBe(financeRu['finance.benefitOnSave']);
});
