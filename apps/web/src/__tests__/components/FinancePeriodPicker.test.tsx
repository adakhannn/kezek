/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { FinancePeriodPicker, financePeriodTitle, stepFinanceAnchor } from '@/components/finance/FinancePeriodPicker';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru' }) }));
const t = (_key: string, fallback?: string) => fallback ?? _key;

test('steps a day, a month from its first day and a year', () => {
    expect(stepFinanceAnchor('day', '2026-12-31', 1)).toBe('2027-01-01');
    expect(stepFinanceAnchor('month', '2026-03-31', -1)).toBe('2026-02-01');
    expect(stepFinanceAnchor('year', '2026-07-15', 1)).toBe('2027-01-01');
});

test('titles the period in the UI language', () => {
    expect(financePeriodTitle('day', '2026-12-07', 'ru')).toBe('7 декабря 2026 г.');
    expect(financePeriodTitle('year', '2026-12-07', 'ru')).toBe('2026');
});

test('arrows move the anchor; the forward arrow stops at today; «Всё время» has no arrows', () => {
    const onAnchorChange = jest.fn();
    const { rerender } = render(
        <FinancePeriodPicker period="day" periods={['day', 'month', 'year', 'all']} anchor="2026-12-07" maxDate="2026-12-07"
            onPeriodChange={jest.fn()} onAnchorChange={onAnchorChange} t={t} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущий период' }));
    expect(onAnchorChange).toHaveBeenCalledWith('2026-12-06');
    expect(screen.getByRole('button', { name: 'Следующий период' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'День' }).getAttribute('aria-pressed')).toBe('true');

    rerender(
        <FinancePeriodPicker period="all" periods={['day', 'month', 'year', 'all']} anchor="2026-12-07"
            onPeriodChange={jest.fn()} onAnchorChange={onAnchorChange} t={t} />,
    );
    expect(screen.queryByRole('button', { name: 'Предыдущий период' })).toBeNull();
});
