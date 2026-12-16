/** @jest-environment jsdom */

import type { SectionStates } from '@shared-client/sections';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';

import { FinanceOffNote, useFinanceOff } from '@/app/_components/sections/FinanceOffNote';
import { SellVisitPackageModal } from '@/app/dashboard/bookings/components/SellVisitPackageModal';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';
import { PackageUsesTab } from '@/app/dashboard/visit-packages/PackageUsesTab';
import VisitPackagesListClient from '@/app/dashboard/visit-packages/VisitPackagesListClient';
import StaffBookingsView from '@/app/staff/bookings/StaffBookingsView';
import { StaffSelectionProvider } from '@/app/staff/staffSelectionContext';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh, replace: jest.fn() }), useSearchParams: () => new URLSearchParams() }));
jest.mock('@/app/staff/bookings/CreateBookingForm', () => ({ CreateBookingForm: () => null }));

/** What the screens say and allow while the owner keeps «Финансы» off (docs/BUSINESS_SECTIONS.md). */
const fetchMock = jest.fn();
const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => body });
beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as never;
});

describe('the days without amounts', () => {
    const Note = ({ to = '2026-12-31' }: { to?: string }) => <FinanceOffNote state={useFinanceOff({ bizId: 'biz-1', branchId: 'br-1', from: '2026-12-01', to })} />;

    it('names the days and the visits without amounts', async () => {
        fetchMock.mockResolvedValue(answer({ ok: true, off_now: false, whole: false, periods: [{ from: '2026-12-03', to: '2026-12-17', visits: 12, package_visits: 1, package_amount: 500 }] }));
        render(<Note />);
        const note = await screen.findByTestId('finance-off-note');
        expect(note.textContent).toContain('С 3 декабря по 17 декабря раздел «Финансы» был выключен. Визитов без сумм: 12.');
        expect(note.textContent).toMatch(/Из них по предоплаченным пакетам: 1 на 500.сом/);
        expect(fetchMock.mock.calls[0][0]).toBe('/api/me/finance-off-periods?bizId=biz-1&branchId=br-1&from=2026-12-01&to=2026-12-31');
    });

    it('says so when it could not be checked, and nothing when finance was on', async () => {
        fetchMock.mockResolvedValue(answer({ ok: false }, false));
        const view = render(<Note />);
        expect((await screen.findByTestId('finance-off-unknown')).textContent).toContain('Итоги могут быть неполными.');
        fetchMock.mockResolvedValue(answer({ ok: true, off_now: false, whole: false, periods: [] }));
        view.rerender(<Note to="2026-12-30" />);
        await waitFor(() => expect(screen.queryByTestId('finance-off-unknown')).toBeNull());
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('finance-off-note')).toBeNull();
    });
});

describe('the sale of a package', () => {
    const plan = { name_ru: 'Пять визитов', visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 10, is_active: true };
    const open = (finance: 'on' | 'off') => {
        fetchMock.mockImplementation(async (url: string) => answer(url.includes('/branches/') ? { ok: true, data: [] }
            : { ok: true, data: { plans: [{ ...plan, id: 'card', name_ru: 'Карта' }, { ...plan, id: 'prepaid', name_ru: 'Предоплата', price: 4000 }] } }));
        render(
            <DashboardBizProvider bizId="biz-1" sections={{ finance } as SectionStates}>
                <SellVisitPackageModal isOpen onClose={jest.fn()} clientId="client" clientName="Айпери" />
            </DashboardBizProvider>,
        );
    };

    it('finance off: prepaid packages are not offered and the dialog says why; discount cards are', async () => {
        open('off');
        expect(await screen.findByRole('option', { name: /^Карта/ })).toBeTruthy();
        expect(screen.queryByRole('option', { name: /^Предоплата/ })).toBeNull();
        expect(screen.getByText('Раздел «Финансы» выключен, поэтому пакеты с предоплатой сейчас не продаются.')).toBeTruthy();
    });

    it('finance on: both are offered', async () => {
        open('on');
        expect(await screen.findByRole('option', { name: /^Предоплата/ })).toBeTruthy();
        expect(screen.queryByText(/Раздел «Финансы» выключен/)).toBeNull();
    });
});

describe('the types of packages', () => {
    const plan = { id: 'p-1', biz_id: 'biz-1', name_ru: 'Пять визитов', name_ky: null, name_en: null, visit_count: 5, validity_days: 90, discount_type: 'percent', discount_value: 100, service_id: null, branch_ids: null, is_active: true, created_at: '', updated_at: '' };
    const show = async (price: number | null, sections: SectionStates) => {
        fetchMock.mockResolvedValue(answer({ ok: true, data: { plans: [{ ...plan, price }] } }));
        const view = render(<DashboardBizProvider bizId="biz-1" sections={sections}><VisitPackagesListClient /></DashboardBizProvider>);
        await screen.findAllByText('Пять визитов');
        const note = screen.queryByTestId('plans-finance-off')?.textContent ?? null;
        view.unmount();
        return note;
    };
    it('a priced one can be made but not sold while finance is off: said here, before a sale', async () => {
        expect(await show(2000, { finance: 'off' } as SectionStates)).toContain('пакеты с предоплатой сейчас не продаются');
    });
    it('nothing to say for a discount card, or with finance on', async () => {
        expect(await show(null, { finance: 'off' } as SectionStates)).toBeNull();
        expect(await show(2000, {} as SectionStates)).toBeNull();
    });
});

describe('«Пришёл» on the master’s own visits', () => {
    const row = (id: string, startAt: string, status = 'confirmed') => ({
        id, status, start_at: startAt, end_at: startAt, client_name: `Клиент ${id}`, client_phone: null, services: null, branches: null, businesses: null,
    });
    const input: ComponentProps<typeof StaffBookingsView> = {
        bizId: 'biz-1', staffId: 'staff-1', branchId: 'branch', past: [], services: [], staff: [], branches: [],
        upcoming: [row('before', '2025-12-31T15:00:00Z'), row('past', '2026-01-01T03:00:00Z'), row('future', '2099-01-01T03:00:00Z'), row('done', '2026-01-01T03:00:00Z', 'paid')],
    };
    const open = (financeOn: boolean) => render(<StaffSelectionProvider staffId="staff-1" financeOn={financeOn}><StaffBookingsView {...input} financeOffSince={financeOn ? null : '2025-12-31T18:00:00.000Z'} /></StaffSelectionProvider>);

    const marks = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('mark-own-visit'));
    let replies: unknown[] = [];
    beforeEach(() => fetchMock.mockImplementation(async (url: string) => (url.includes('mark-own-visit') ? replies.shift() : answer({ ok: true, items: [], data: [] }))));

    it('only while finance is off, and only on a visit since that day that has begun and is not finished', () => {
        const view = open(true);
        expect(screen.queryByTestId('own-visit-mark')).toBeNull();
        expect(screen.queryByTestId('own-visit-hint')).toBeNull();
        view.unmount();
        open(false);
        expect(screen.getAllByTestId('own-visit-mark')).toHaveLength(1);
        expect(screen.getByTestId('own-visit-hint').textContent).toContain('смена не нужна. Отмечайте здесь визиты с 1 января. Более ранние отметит руководитель.');
    });

    it('asks first, names the business, and shows the refusal in the dialog', async () => {
        replies = [answer({ ok: false, message: 'Раздел «Финансы» снова включён. Завершите визит в смене.' }, false), answer({ ok: true })];
        open(false);
        fireEvent.click(screen.getByTestId('own-visit-mark'));
        const dialog = await screen.findByRole('dialog');
        expect(dialog.textContent).toContain('Визит «Клиент past» будет завершён. Изменить отметку сможет только руководитель.');
        expect(marks()).toEqual([]);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Пришёл' }));
        expect(await within(dialog).findByText('Раздел «Финансы» снова включён. Завершите визит в смене.')).toBeTruthy();
        expect(marks()[0]).toEqual(['/api/bookings/past/mark-own-visit', { method: 'POST', headers: { 'x-kezek-biz-id': 'biz-1' } }]);
        await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Пришёл' }).hasAttribute('disabled')).toBe(false));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Пришёл' }));
        expect(await screen.findByText('Визит отмечен')).toBeTruthy();
        expect(mockRefresh).toHaveBeenCalledTimes(2);
    });
});

describe('«Списания» of the packages page', () => {
    it('undoes a wrongly used visit without the finance section', async () => {
        fetchMock.mockResolvedValue(answer({ ok: true, data: {
            dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: null, asOf: '2026-12-16', sales: { count: 1, total: 4000, cash: 4000, card: 0, transfer: 0 },
            advanceRemaining: 800, advancePackages: 1, expiredUnused: 0, salesList: [], refunds: { count: 0, total: 0, cash: 0, card: 0, transfer: 0 }, refundsList: [],
            uses: [{ id: 'use-1', usedAt: '2026-12-10T05:00:00Z', clientName: 'Айпери', planName: 'Пять визитов', visitValue: 800, bookingId: 'b-1', revertedAt: null, canRevert: true }],
        } }));
        render(<PackageUsesTab />);
        expect(await screen.findByText(/Айпери/)).toBeTruthy();
        expect(fetchMock.mock.calls[0][0]).toContain('/api/dashboard/finance/packages?');
        // The money of the section is not here: only the visits.
        expect(document.body.textContent).not.toMatch(/4.000/);
    });
});
