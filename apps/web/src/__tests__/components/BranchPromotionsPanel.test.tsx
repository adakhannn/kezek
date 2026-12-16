/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import BranchPromotionsPanel from '@/app/dashboard/branches/[id]/BranchPromotionsPanel';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        locale: 'ru',
        t: (key: string, fallback?: string) => ({
            ...(jest.requireActual('@/app/_components/i18n/dictionaries/branches.ru').branchesRu as Record<string, string>),
            ...(jest.requireActual('@/app/_components/i18n/dictionaries/promotion.ru').promotionRu as Record<string, string>),
        })[key] ?? fallback ?? key,
    }),
}));

const promotion = {
    id: 'test-promotion', title_ru: 'LIVE TEST promotion', promotion_type: 'free_after_n_visits',
    params: { visit_count: 3 }, is_active: false, created_at: '2026-10-09T00:00:00Z', usage_count: 0,
};
const json = (body: unknown) => ({ ok: true, json: async () => body });
const list = (promotions: unknown[]) => json({ ok: true, data: { promotions } });
const planOk = json({ ok: true, data: { entitlements: { launched: true, features: ['promotions'], plan: { code: 'studio' } }, plans: [] } });
const planWithout = json({ ok: true, data: {
    entitlements: { launched: true, features: [], plan: { code: 'start' } },
    plans: [{ code: 'start', features: [] }, { code: 'studio', features: ['promotions'] }],
} });

/** Routes fetch by URL: the billing overview, then the queued promotion answers in order. */
function mockFetch(plan: unknown, ...answers: unknown[]) {
    const queue = [...answers];
    global.fetch = jest.fn(async (url: RequestInfo | URL) => (String(url) === '/api/dashboard/billing' ? plan : queue.shift())) as unknown as typeof fetch;
}
const promotionCalls = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url) !== '/api/dashboard/billing');

test('renders rows with their condition and formatted dates', async () => {
    mockFetch(planOk, list([promotion, { ...promotion, id: 'active', title_ru: 'Active promotion', is_active: true, valid_from: '2026-12-01', valid_to: '2026-12-31' }]));
    render(<BranchPromotionsPanel branchId="branch" />);
    expect(await screen.findByText('LIVE TEST promotion')).toBeTruthy();
    expect(screen.getByText('Active promotion')).toBeTruthy();
    expect(screen.getAllByText('Каждый 3-й визит в этом филиале — бесплатно')).toHaveLength(2);
    expect(screen.getByText('Действует: 01.12.2026 — 31.12.2026')).toBeTruthy();
    expect(screen.queryByText('Акций пока нет')).toBeNull();
});

test('a legacy type is shown as not applied and can only be switched off or deleted (R1)', async () => {
    mockFetch(planOk, list([{ ...promotion, id: 'old', promotion_type: 'birthday_discount', params: { discount_percent: 10 }, is_active: true }]));
    render(<BranchPromotionsPanel branchId="branch" />);
    expect(await screen.findByText('Этот тип акции больше не применяется к визитам. Её можно выключить или удалить.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Редактировать', exact: true })).toBeNull();
    expect(screen.getByRole('button', { name: 'Деактивировать', exact: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Удалить', exact: true })).toBeTruthy();
});

test.each([
    ['with the count', 3, 'Удалить акцию? Записавшиеся до выключения раздела «Акции» потеряют обещанную скидку. Таких будущих записей в филиале: 3. '],
    ['count not read', null, 'Удалить акцию? Записавшиеся до выключения раздела «Акции» потеряют обещанную скидку. '],
    ['nobody booked', 0, 'Удалить акцию? '],
])('deleting a promotion stopped with the section says who loses the discount: %s', async (_name, promised, start) => {
    mockFetch(planOk, list([{ ...promotion, promised_bookings: promised }]));
    render(<BranchPromotionsPanel branchId="branch" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить', exact: true }));
    expect(await screen.findByText(`${start}Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.`)).toBeTruthy();
});

test('creates with the typed N and inactive state; no default value is added', async () => {
    mockFetch(planOk, list([]), json({ ok: true, data: { promotion } }), list([promotion]));
    render(<BranchPromotionsPanel branchId="branch" />);
    await screen.findByText('Акций пока нет');
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить акцию' }));
    fireEvent.change(screen.getByLabelText('Название акции (русский) *'), { target: { value: promotion.title_ru } });
    fireEvent.change(screen.getByLabelText('Название акции (кыргызский)'), { target: { value: 'Ky title' } });
    fireEvent.change(screen.getByLabelText('Количество визитов (N)'), { target: { value: '3' } });
    fireEvent.click(screen.getByLabelText('Активна (отображается клиентам)'));
    fireEvent.click(screen.getByRole('button', { name: 'Создать', exact: true }));
    expect(await screen.findByText(promotion.title_ru)).toBeTruthy();
    await waitFor(() => expect(promotionCalls()).toHaveLength(3));
    const payload = JSON.parse(promotionCalls()[1][1]?.body as string);
    expect(payload).toMatchObject({ promotion_type: 'free_after_n_visits', params: { visit_count: 3 }, is_active: false, title_ky: 'Ky title', title_en: null });
});

test('inline validation stops an empty or out-of-range value before the request (R2, R10)', async () => {
    mockFetch(planOk, list([]));
    render(<BranchPromotionsPanel branchId="branch" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить акцию' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать', exact: true }));
    expect(await screen.findByText('Количество визитов — целое число от 2 до 1000')).toBeTruthy();
    expect(screen.getByText('Укажите название акции на русском')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Тип акции *'), { target: { value: 'first_visit_discount' } });
    fireEvent.change(screen.getByLabelText('Процент скидки'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать', exact: true }));
    expect(await screen.findByText('Процент скидки — целое число от 1 до 100')).toBeTruthy();
    expect(promotionCalls()).toHaveLength(1);
});

test('the plan is checked on open: without promotions the upgrade dialog opens instead of the form (R10)', async () => {
    mockFetch(planWithout, list([]));
    render(<BranchPromotionsPanel branchId="branch" />);
    await screen.findByText('Акций пока нет');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Добавить акцию' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Добавить акцию' }));
    expect(screen.queryByLabelText('Название акции (русский) *')).toBeNull();
    expect(promotionCalls()).toHaveLength(1);
});

test('edit warns that only future visits change and keeps a rejected value with a human message', async () => {
    mockFetch(planOk, list([promotion]), {
        ok: false,
        json: async () => ({ ok: false, error: 'validation', message: 'Количество визитов — целое число от 2 до 1000', details: { field: 'params.visit_count', code: 'visit_count_invalid' } }),
    });
    render(<BranchPromotionsPanel branchId="branch" />);
    await screen.findByText(promotion.title_ru);
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать', exact: true }));
    expect(screen.getByText('Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Название акции (русский) *'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить', exact: true }));
    expect(await screen.findByText('Количество визитов — целое число от 2 до 1000')).toBeTruthy();
    expect(screen.queryByText('validation', { exact: true })).toBeNull();
    expect((screen.getByLabelText('Количество визитов (N)') as HTMLInputElement).value).toBe('3');
});

test('promotion activity label has its own input identity beside the branch form', async () => {
    mockFetch(planOk, list([promotion]));
    render(<><label htmlFor="is_active">Branch activity</label><input id="is_active" type="checkbox" defaultChecked />
        <BranchPromotionsPanel branchId="branch" /></>);
    await screen.findByText(promotion.title_ru);
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать', exact: true }));
    const promotionInput = screen.getByLabelText('Активна (отображается клиентам)') as HTMLInputElement;
    expect(promotionInput.id).not.toBe('is_active');
    fireEvent.click(screen.getByText('Активна (отображается клиентам)', { exact: true }));
    expect(promotionInput.checked).toBe(true);
    expect((screen.getByLabelText('Branch activity') as HTMLInputElement).checked).toBe(true);
});
