/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { PlanUpgradeDialog, PlanUpgradeNotice } from './PlanUpgradeNotice';

import { ru } from '@/app/_components/i18n/dictionaries/ru';
import { planUpgradeFromPayload } from '@/lib/billing/planUpgrade';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key }) };
});

const STAFF_LIMIT = planUpgradeFromPayload({ ok: false, error: 'plan_limit', details: { code: 'STAFF_LIMIT_REACHED', active: 2, limit: 2, plan: 'start', upgrade_to: 'studio' } })!;

test('the inline notice explains the limit and links to the billing page', () => {
    const onClose = jest.fn();
    render(<PlanUpgradeNotice info={STAFF_LIMIT} onClose={onClose} />);
    expect(screen.getByText('На тарифе «Старт» можно до 2 активных мастеров. Перейдите на тариф «Студия» или отключите мастера.')).toBeTruthy();
    expect(screen.getByTestId('plan-upgrade-link').getAttribute('href')).toBe('/dashboard/billing');
    fireEvent.click(screen.getByLabelText(ru['common.close']));
    expect(onClose).toHaveBeenCalled();
});

test('the dialog shows only while there is something to explain', () => {
    const { rerender } = render(<PlanUpgradeDialog info={null} onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<PlanUpgradeDialog info={{ kind: 'feature', feature: 'promotions', requiredPlan: 'studio', plan: 'start' }} onClose={jest.fn()} />);
    expect(screen.getByRole('dialog').textContent).toContain('«Акции» доступно на тарифе «Студия» и выше.');
    expect(screen.getByTestId('plan-upgrade-link').getAttribute('href')).toBe('/dashboard/billing');
});
