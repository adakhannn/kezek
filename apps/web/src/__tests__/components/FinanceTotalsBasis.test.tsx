/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { AllStaffFinanceStatsTotals } from '@/app/dashboard/finance/components/AllStaffFinanceStatsSections';
import { ru as financeRu } from '@/app/_components/i18n/dictionaries/ru';
import { ky as financeKy } from '@/app/_components/i18n/dictionaries/ky';
import { en as financeEn } from '@/app/_components/i18n/dictionaries/en';
import type { TotalStats } from '@/app/dashboard/finance/components/allStaffFinanceStatsTypes';

const totals: TotalStats = {
    totalAmount:301,totalConsumables:49,totalMaster:181,totalSalon:169,totalLateMinutes:0,
    totalShifts:1,totalOpenShifts:0,totalClosedShifts:1,
};

test.each([['ru',financeRu],['ky',financeKy],['en',financeEn]] as const)(
    'shows the turnover, consumables apart and the shares as percents of the turnover in %s', (locale,dictionary) => {
        const t = (key: string,fallback?: string) => (dictionary as Record<string,string>)[key] ?? fallback ?? key;
        render(<AllStaffFinanceStatsTotals totalStats={totals} locale={locale} periodLabel="LIVE TEST" t={t} />);
        // docs/FINANCE_RULES.md: «Оборот» is the services only; percents are taken of it, as in the app.
        expect(screen.getByText(dictionary['finance.turnover'])).toBeTruthy();
        // The currency comes from the dictionary: 'сом' in ru and ky, 'som' in en (FE-10).
        const money = (amount: number) => dictionary['finance.money'].replace('{amount}', String(amount));
        expect(screen.getByText(money(301))).toBeTruthy();
        expect(screen.getByText(`${dictionary['finance.consumablesRevenue']}: ${money(49)}`)).toBeTruthy();
        const pct = (value: string) => (locale === 'en' ? value : value.replace('.', ','));
        expect(screen.getByText(`${pct('60.1%')} ${dictionary['finance.share.split']}`)).toBeTruthy();
        // The business part is taken apart: 181 + 120 is the turnover of 301, the consumables are paid on top of it.
        expect(screen.getByText(dictionary['finance.share.salonWithConsumables']
            .replace('{share}', money(120)).replace('{percent}', pct('39.9%')).replace('{amount}', money(49)))).toBeTruthy();
    },
);

const t = (key: string,fallback?: string) => (financeRu as Record<string,string>)[key] ?? fallback ?? key;

test('does not show NaN or Infinity for an empty period',() => {
    render(<AllStaffFinanceStatsTotals totalStats={{...totals,totalAmount:0,totalConsumables:0,totalMaster:0,totalSalon:0}}
        locale="ru" periodLabel="Empty" t={t} />);
    expect(screen.getAllByText('0% от выручки')).toHaveLength(2);
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
});

test('materials-only receipts: no turnover, so no misleading percent',() => {
    render(<AllStaffFinanceStatsTotals totalStats={{...totals,totalAmount:0,totalConsumables:49,totalMaster:0,totalSalon:49}}
        locale="ru" periodLabel="Materials" t={t} />);
    expect(screen.getByText('0% от выручки')).toBeTruthy();
    expect(screen.getByText('0 сом (0%) + расходники 49 сом')).toBeTruthy();
    expect(screen.getByText('Расходники: 49 сом')).toBeTruthy();
});

test('does not clamp actual payouts or business losses to a misleading percentage',() => {
    render(<AllStaffFinanceStatsTotals totalStats={{...totals,totalAmount:100,totalConsumables:0,totalMaster:200,totalSalon:-100}}
        locale="ru" periodLabel="Guarantee" t={t} />);
    expect(screen.getByText('200% от выручки')).toBeTruthy();
    // A negative salon share is explained instead of a negative percent.
    expect(screen.getByText(financeRu['finance.salonNegativeHint'])).toBeTruthy();
});
