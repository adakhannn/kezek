/** @jest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { BillingPageClient } from './BillingPageClient';
import { PlanChoiceFlow } from './components/PlanChoiceFlow';
import { ReportPaymentForm } from './components/ReportPaymentForm';

import { billingOverviewFixture } from '@/__tests__/fixtures/billingFixture';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key }) };
});

type Call = { url: string; init?: RequestInit };
let calls: Call[];

function mockFetch(responses: Record<string, { status?: number; body: unknown }>) {
    calls = [];
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        const response = responses[url] ?? { status: 404, body: { ok: false, error: 'not_found' } };
        const status = response.status ?? 200;
        return { ok: status < 400, status, json: async () => response.body } as Response;
    }) as unknown as typeof fetch;
}

const ISSUED_INVOICE = {
    id: '11111111-1111-4111-8111-111111111111', number: 'KZ-2026-000001', plan_code: 'studio', billing_cycle: 'month', period_kind: 'new',
    period_start: null, period_end: null, price_tyiyn: 99000, discount_tyiyn: 0, total_tyiyn: 99000, tax_line: { mode: 'none' },
    promo_code: null, status: 'issued', issued_at: '2026-12-02T05:00:00Z', due_at: '2026-12-09T05:00:00Z', paid_at: null, void_reason: null,
    seller: { name: 'ОсОО Kelchi', inn: '01234567890123', bank_name: 'Банк', account: '1234567890', qr_payload: 'https://pay.example/qr/1' },
    buyer: { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош' }, offer_version: 'v1',
};

describe('BillingPageClient', () => {
    test('before launch: «Тарифы скоро» with the read-only catalog', () => {
        render(<BillingPageClient bizId="biz-1" initial={billingOverviewFixture({ launched: false })} />);
        expect(screen.getByText(ru['billing.prelaunch.title'])).toBeTruthy();
        expect(screen.getByTestId('plan-card-salon')).toBeTruthy();
        expect(screen.queryByTestId('choose-plan-studio')).toBeNull();
    });

    test('before launch: the limits in force are the prelaunch values the server sends, WhatsApp with whom it touches, and the cards show each plan\'s AI quotas', () => {
        const initial = billingOverviewFixture({ launched: false });
        initial.entitlements = {
            ...initial.entitlements!, launched: false, status: null, subscription: null,
            limits: { active_staff: null, branches: 1, whatsapp_monthly: 50, assistant_monthly: 50, client_assistant_monthly: 100 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 7, assistant_this_month: 12, client_assistant_this_month: 0 },
        };
        const { unmount } = render(<BillingPageClient bizId="biz-1" initial={initial} />);
        expect(screen.getByText(ru['billing.prelaunch.text'])).toBeTruthy();
        expect(screen.getByTestId('billing-prelaunch-usage').textContent).toContain(ru['billing.usage.prelaunchTitle']);
        expect(screen.getByTestId('usage-whatsapp').textContent).toContain('7 из 50');
        expect(screen.getByTestId('usage-whatsapp-note').textContent).toBe(ru['billing.usage.whatsappPrelaunchNote']);
        expect(screen.getByTestId('usage-assistant').textContent).toContain('12 из 50');
        expect(screen.getByTestId('usage-client-assistant').textContent).toContain('0 из 100');
        expect(screen.queryByTestId('usage-staff')).toBeNull();
        expect(screen.getByTestId('plan-card-start').textContent).toContain('ИИ-помощник: 10 вопросов в месяц');
        expect(screen.getByTestId('plan-card-start').textContent).toContain('Чат-запись для клиентов (сайт и мессенджеры): не входит');
        expect(screen.getByTestId('plan-card-salon').textContent).toContain('ИИ-помощник: 300 вопросов в месяц');
        expect(screen.getByTestId('plan-card-salon').textContent).toContain('Чат-запись для клиентов (сайт и мессенджеры): 1\u00a0000 сообщений в месяц');
        expect(screen.getByTestId('plan-cards-ai-note').textContent).toBe(ru['billing.plans.aiNote']);
        expect(document.body.textContent).not.toMatch(/\$|USD|micro/);

        // A database without the limit of WhatsApp sends null: nothing is said about it.
        unmount();
        initial.entitlements = { ...initial.entitlements!, limits: { ...initial.entitlements!.limits, whatsapp_monthly: null } };
        render(<BillingPageClient bizId="biz-1" initial={initial} />);
        expect(screen.getByTestId('usage-assistant')).toBeTruthy();
        expect(screen.queryByTestId('usage-whatsapp')).toBeNull();
        expect(screen.queryByTestId('usage-whatsapp-note')).toBeNull();
    });

    test('after launch the usage shows this month\'s AI questions and client chat messages; a quota of 0 reads «не входит»', () => {
        render(<BillingPageClient bizId="biz-1" initial={billingOverviewFixture()} />);
        expect(screen.getByTestId('usage-assistant').textContent).toContain('4 из 10');
        expect(screen.getByTestId('usage-client-assistant').textContent).toContain(ru['billing.usage.notIncluded']);
        expect(screen.getByTestId('usage-whatsapp').textContent).toContain(ru['billing.usage.notIncluded']);
        expect(screen.queryByTestId('usage-ai-note-assistant')).toBeNull();
        expect(screen.getByTestId('plan-card-studio').textContent).toContain('Чат-запись для клиентов (сайт и мессенджеры): 200 сообщений в месяц');
    });

    const trial = (limits: { assistant_monthly: number; client_assistant_monthly: number }) => {
        const initial = billingOverviewFixture();
        initial.entitlements = {
            ...initial.entitlements!, status: 'trialing', plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' },
            limits: { active_staff: 12, branches: 3, whatsapp_monthly: 500, ...limits },
            over_limit: { active_staff: false, branches: false },
        };
        return initial;
    };

    test('during a trial the usage shows the trial bound and, per feature, that it is below the plan (Salon 300 / 1 000)', () => {
        render(<BillingPageClient bizId="biz-1" initial={trial({ assistant_monthly: 50, client_assistant_monthly: 100 })} />);
        expect(screen.getByTestId('usage-assistant').textContent).toContain('4 из 50');
        expect(screen.getByTestId('usage-ai-note-assistant').textContent).toBe('В пробный период ИИ-помощник отвечает на 50 вопросов в месяц, в тарифе — 300 вопросов.');
        expect(screen.getByTestId('usage-ai-note-client-assistant').textContent)
            .toBe('В пробный период чат-запись для клиентов принимает 100 сообщений в месяц, в тарифе — 1\u00a0000 сообщений.');
    });

    test('no trial note for a feature whose trial limit equals the plan, or that is off', () => {
        render(<BillingPageClient bizId="biz-1" initial={trial({ assistant_monthly: 300, client_assistant_monthly: 0 })} />);
        expect(screen.queryByTestId('usage-ai-note-assistant')).toBeNull();
        expect(screen.queryByTestId('usage-ai-note-client-assistant')).toBeNull();
    });

    test('a feature that refuses now reads «лимит исчерпан до …» even with questions left; an off feature reads «не входит»', () => {
        const initial = billingOverviewFixture();
        initial.entitlements = {
            ...initial.entitlements!,
            limits: { ...initial.entitlements!.limits, assistant_monthly: 10, client_assistant_monthly: 200 },
            usage: { ...initial.entitlements!.usage, assistant_this_month: 4, client_assistant_this_month: 12 },
            ai_state: { assistant: 'cost_cap', client_assistant: 'off' },
            ai_resets_at: '2026-12-31T19:00:00Z',
        };
        render(<BillingPageClient bizId="biz-1" initial={initial} />);
        expect(screen.getByTestId('usage-assistant').textContent).toContain('лимит исчерпан до 1 января 2027');
        expect(screen.getByTestId('usage-assistant').textContent).not.toContain('4 из 10');
        expect(screen.getByTestId('usage-assistant').querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('10');
        expect(screen.getByTestId('usage-client-assistant').textContent).toContain(ru['billing.usage.notIncluded']);
        expect(screen.getByTestId('usage-client-assistant').querySelector('[role=progressbar]')).toBeNull();
        initial.entitlements.ai_state = { assistant: 'quota', client_assistant: 'ok' };
        initial.entitlements.usage = { ...initial.entitlements.usage, assistant_this_month: 10 };
        cleanup();
        render(<BillingPageClient bizId="biz-1" initial={initial} />);
        expect(screen.getByTestId('usage-assistant').textContent).toContain('лимит исчерпан до 1 января 2027');
        expect(screen.getByTestId('usage-client-assistant').textContent).toContain('12 из 200');
        expect(document.body.textContent).not.toMatch(/\$|USD/);
    });

    test.each([[true], [false]])('WhatsApp messages that are used up read «лимит исчерпан до …»; a plan without them reads «не входит» (launched: %s)', (launched) => {
        const page = (limit: number, used: number) => {
            const initial = billingOverviewFixture(launched ? {} : { launched: false });
            const ent = initial.entitlements!;
            initial.entitlements = {
                ...ent, launched, limits: { ...ent.limits, whatsapp_monthly: limit }, usage: { ...ent.usage, whatsapp_this_month: used }, ai_resets_at: '2026-12-31T19:00:00Z',
            };
            cleanup();
            render(<BillingPageClient bizId="biz-1" initial={initial} />);
            return screen.getByTestId('usage-whatsapp').textContent;
        };
        expect(page(50, 49)).toContain('49 из 50');
        expect(page(50, 50)).toContain('лимит исчерпан до 1 января 2027');
        expect(page(50, 51)).toContain('лимит исчерпан до 1 января 2027');
        expect(page(0, 0)).toContain(ru['billing.usage.notIncluded']);
    });

    test('an API answer without the AI fields shows no AI rows and no note', () => {
        const initial = billingOverviewFixture({ plans: billingOverviewFixture().plans.map(({ assistant_monthly_quota: _a, client_assistant_monthly_quota: _c, ...plan }) => plan as never) });
        initial.entitlements = { ...initial.entitlements!, limits: { active_staff: 2, branches: 1, whatsapp_monthly: 0 } };
        render(<BillingPageClient bizId="biz-1" initial={initial} />);
        expect(screen.queryByTestId('usage-assistant')).toBeNull();
        expect(screen.queryByTestId('plan-cards-ai-note')).toBeNull();
        expect(screen.getByTestId('plan-card-start').textContent).not.toContain('ИИ-помощник');
    });

    test('after launch: status, usage over the limit, and the choose buttons for the owner', () => {
        render(<BillingPageClient bizId="biz-1" initial={billingOverviewFixture()} />);
        expect(screen.getByTestId('billing-status-line').textContent).toBe(ru['billing.current.free']);
        expect(screen.getByText(ru['billing.overLimit.title'])).toBeTruthy();
        expect(screen.getByTestId('usage-staff').textContent).toContain('3 из 2');
        expect(screen.getByTestId('choose-plan-studio')).toBeTruthy();
        expect(screen.queryByTestId('choose-plan-start')).toBeNull();
    });

    test('a manager sees the plan but cannot choose one', () => {
        render(<BillingPageClient bizId="biz-1" initial={billingOverviewFixture({ role: 'manager', can_manage: false, can_cancel_renewal: false })} />);
        expect(screen.getByText(ru['billing.managerNote'])).toBeTruthy();
        expect(screen.queryByTestId('choose-plan-studio')).toBeNull();
    });
});

describe('PlanChoiceFlow', () => {
    afterEach(() => { (global as { fetch?: unknown }).fetch = undefined; });

    test('without buyer details the flow starts with the buyer form and validates the INN', async () => {
        mockFetch({});
        render(<PlanChoiceFlow bizId="biz-1" overview={billingOverviewFixture()} planCode="studio" cycle="month" onClose={jest.fn()} onChanged={jest.fn()} onDowngraded={jest.fn()} />);
        expect(screen.getByTestId('plan-flow-buyer')).toBeTruthy();
        fireEvent.change(screen.getByLabelText(ru['billing.field.legalName']), { target: { value: 'ИП Асанова' } });
        fireEvent.change(screen.getByLabelText(ru['billing.field.inn']), { target: { value: '123' } });
        fireEvent.change(screen.getByLabelText(ru['billing.field.address']), { target: { value: 'Ош, Ленина 1' } });
        fireEvent.click(screen.getByText(ru['billing.buyer.save']));
        expect(await screen.findByText(ru['billing.buyer.error.inn'])).toBeTruthy();
        expect(calls).toHaveLength(0);
    });

    test('offer step: the box is unchecked, then acceptance and the invoice are requested in order', async () => {
        const overview = billingOverviewFixture();
        overview.entitlements!.subscription!.buyer = { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош' };
        mockFetch({
            '/api/dashboard/billing/accept-offer': { body: { ok: true, data: { offer_version: 'v1' } } },
            '/api/dashboard/billing/invoices': { body: { ok: true, data: { invoice: ISSUED_INVOICE, reused: false } } },
        });
        const onChanged = jest.fn();
        render(<PlanChoiceFlow bizId="biz-1" overview={overview} planCode="studio" cycle="month" onClose={jest.fn()} onChanged={onChanged} onDowngraded={jest.fn()} />);
        expect(screen.getByTestId('plan-flow-offer')).toBeTruthy();
        expect(screen.getByTestId('plan-flow-price').textContent).toContain('990');
        expect(screen.getByText(ru['billing.tax.none'])).toBeTruthy();
        // The same limits as the app's choose screen: masters, branches, WhatsApp and both AI features.
        expect(screen.getByTestId('plan-flow-includes').textContent).toBe([
            ru['billing.offer.includes'], 'Активные мастера: до 5', 'Филиалы: до 1', 'WhatsApp клиентам: 150 в месяц',
            'ИИ-помощник: 100 вопросов в месяц', 'Чат-запись для клиентов (сайт и мессенджеры): 200 сообщений в месяц',
            'Итоги недели на почту: входит (состав зависит от тарифа)',
        ].join(''));
        const checkbox = screen.getByTestId('accept-offer') as HTMLInputElement;
        expect(checkbox.checked).toBe(false);
        expect((screen.getByTestId('plan-flow-issue') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(checkbox);
        await act(async () => { fireEvent.click(screen.getByTestId('plan-flow-issue')); });
        await waitFor(() => expect(screen.getByTestId('plan-flow-invoice')).toBeTruthy());
        expect(calls.map(call => call.url)).toEqual(['/api/dashboard/billing/accept-offer', '/api/dashboard/billing/invoices']);
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({ offer_version: 'v1' });
        expect(JSON.parse(String(calls[1].init?.body))).toEqual({ plan_code: 'studio', billing_cycle: 'month' });
        expect(screen.getByTestId('invoice-document').textContent).toContain('KZ-2026-000001');
        expect(screen.getByTestId('payment-instructions').textContent).toContain('KZ-2026-000001');
        expect(onChanged).toHaveBeenCalled();
    });

    test('409 downgrade_next_period switches to the downgrade step', async () => {
        const overview = billingOverviewFixture({ offer: { ...billingOverviewFixture().offer, accepted: true, accepted_at: '2026-12-01T00:00:00Z' } });
        overview.entitlements!.subscription!.buyer = { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош' };
        overview.entitlements!.usage = { active_staff: 6, branches: 1, whatsapp_this_month: 0 };
        mockFetch({
            '/api/dashboard/billing/invoices': { status: 409, body: { ok: false, error: 'downgrade_next_period', details: { code: 'BILLING_DOWNGRADE_NEXT_PERIOD' } } },
            '/api/dashboard/billing/downgrade': { body: { ok: true, data: { entitlements: {} } } },
        });
        const onDowngraded = jest.fn();
        render(<PlanChoiceFlow bizId="biz-1" overview={overview} planCode="studio" cycle="month" onClose={jest.fn()} onChanged={jest.fn()} onDowngraded={onDowngraded} />);
        await act(async () => { fireEvent.click(screen.getByTestId('plan-flow-issue')); });
        await waitFor(() => expect(screen.getByTestId('plan-flow-downgrade')).toBeTruthy());
        expect(screen.getByTestId('plan-flow-downgrade-over').textContent).toContain('до 5 активных мастеров, а у вас 6');
        await act(async () => { fireEvent.click(screen.getByTestId('plan-flow-downgrade-confirm')); });
        await waitFor(() => expect(onDowngraded).toHaveBeenCalled());
        expect(JSON.parse(String(calls[1].init?.body))).toEqual({ plan_code: 'studio' });
    });

    test('an API error is shown as its localized message', async () => {
        const overview = billingOverviewFixture({ offer: { ...billingOverviewFixture().offer, accepted: true, accepted_at: '2026-12-01T00:00:00Z' } });
        overview.entitlements!.subscription!.buyer = { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош' };
        mockFetch({ '/api/dashboard/billing/invoices': { status: 409, body: { ok: false, error: 'billing_unavailable', message: 'raw', details: { code: 'BILLING_SELLER_MISSING' } } } });
        render(<PlanChoiceFlow bizId="biz-1" overview={overview} planCode="studio" cycle="year" onClose={jest.fn()} onChanged={jest.fn()} onDowngraded={jest.fn()} />);
        await act(async () => { fireEvent.click(screen.getByTestId('plan-flow-issue')); });
        expect(await screen.findByText(ru['billing.error.sellerMissing'])).toBeTruthy();
    });
});

describe('another tab switched the business (B-018)', () => {
    const TEXT = 'Открыт другой бизнес. Обновите экран и повторите.';
    const refused = { status: 409, body: { ok: false, error: 'business_mismatch', message: TEXT } };
    const bizOf = (call: Call) => (call.init?.headers as Record<string, string> | undefined)?.['x-kezek-biz-id'];
    const withBuyer = (accepted: boolean) => {
        const overview = billingOverviewFixture({ offer: { ...billingOverviewFixture().offer, accepted } });
        overview.entitlements!.subscription!.buyer = { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош' };
        return overview;
    };
    const flow = (overview: ReturnType<typeof withBuyer>, planCode = 'studio') =>
        render(<PlanChoiceFlow bizId="biz-1" overview={overview} planCode={planCode} cycle="month" onClose={jest.fn()} onChanged={jest.fn()} onDowngraded={jest.fn()} />);
    const refuse = (...paths: string[]) => mockFetch(Object.fromEntries(paths.map((path) => [`/api/dashboard/billing/${path}`, refused])));
    const expectRefused = async (paths: string[]) => {
        expect(await screen.findByText(TEXT)).toBeTruthy();
        expect(calls.map((call) => call.url)).toEqual(paths.map((path) => `/api/dashboard/billing/${path}`));
        for (const call of calls) expect(bizOf(call)).toBe('biz-1');
    };
    afterEach(() => { (global as { fetch?: unknown }).fetch = undefined; });

    test('buyer details: the text, and the flow stays on its step', async () => {
        refuse('buyer');
        flow(billingOverviewFixture() as ReturnType<typeof withBuyer>);
        fireEvent.change(screen.getByLabelText(ru['billing.field.legalName']), { target: { value: 'ИП Асанова' } });
        fireEvent.change(screen.getByLabelText(ru['billing.field.inn']), { target: { value: '12345678901234' } });
        fireEvent.change(screen.getByLabelText(ru['billing.field.address']), { target: { value: 'Ош, Ленина 1' } });
        fireEvent.click(screen.getByText(ru['billing.buyer.save']));
        await expectRefused(['buyer']);
        expect(screen.getByTestId('plan-flow-buyer')).toBeTruthy();
    });

    test('the offer: after the refusal no invoice is asked for', async () => {
        refuse('accept-offer', 'invoices');
        flow(withBuyer(false));
        fireEvent.click(screen.getByTestId('accept-offer'));
        fireEvent.click(screen.getByTestId('plan-flow-issue'));
        await expectRefused(['accept-offer']);
    });

    test('the invoice: not shown as issued', async () => {
        refuse('invoices');
        flow(withBuyer(true));
        fireEvent.click(screen.getByTestId('plan-flow-issue'));
        await expectRefused(['invoices']);
        expect(screen.queryByTestId('plan-flow-invoice')).toBeNull();
    });

    test('the downgrade', async () => {
        mockFetch({
            '/api/dashboard/billing/invoices': { status: 409, body: { ok: false, error: 'downgrade_next_period' } },
            '/api/dashboard/billing/downgrade': refused,
        });
        flow(withBuyer(true));
        fireEvent.click(screen.getByTestId('plan-flow-issue'));
        fireEvent.click(await screen.findByTestId('plan-flow-downgrade-confirm'));
        await expectRefused(['invoices', 'downgrade']);
    });

    test.each([[false, 'cancel-renewal'], [true, 'resume-renewal']])('the renewal (cancelled already: %s): the text, no «отменено» or «возобновлено»', async (cancelled, path) => {
        const initial = billingOverviewFixture();
        initial.entitlements = {
            ...initial.entitlements!, status: 'active', plan: { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' },
            subscription: { ...initial.entitlements!.subscription!, plan_code: 'studio', status: 'active', billing_cycle: 'month', current_period_end: '2027-01-15T00:00:00Z', cancel_at_period_end: cancelled },
        };
        refuse(path);
        render(<BillingPageClient bizId="biz-1" initial={initial} />);
        fireEvent.click(screen.getByTestId(`billing-${path}`));
        if (!cancelled) fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: ru['billing.current.cancelConfirm'] }));
        await expectRefused([path]);
        expect(screen.queryByText(ru['billing.current.cancelled'])).toBeNull();
        expect(screen.queryByText(ru['billing.current.resumed'])).toBeNull();
    });
});

describe('ReportPaymentForm', () => {
    afterEach(() => { (global as { fetch?: unknown }).fetch = undefined; });

    test('asks for a reference or a receipt before sending', async () => {
        mockFetch({});
        render(<ReportPaymentForm invoiceId={ISSUED_INVOICE.id} issuedAt={ISSUED_INVOICE.issued_at} onReported={jest.fn()} />);
        await act(async () => { fireEvent.click(screen.getByText(ru['billing.report.submit'])); });
        expect(screen.getByText(ru['billing.report.error.evidence'])).toBeTruthy();
        expect(calls).toHaveLength(0);
    });

    test('rejects a wrong file type and sends multipart with the reference', async () => {
        mockFetch({ [`/api/dashboard/billing/invoices/${ISSUED_INVOICE.id}/report-payment`]: { body: { ok: true, data: { payment: { id: 'p1', status: 'pending' } } } } });
        const onReported = jest.fn();
        const { container } = render(<ReportPaymentForm invoiceId={ISSUED_INVOICE.id} issuedAt={ISSUED_INVOICE.issued_at} onReported={onReported} />);
        const file = container.querySelector('input[type="file"]') as HTMLInputElement;
        fireEvent.change(file, { target: { files: [new File(['x'], 'r.gif', { type: 'image/gif' })] } });
        await act(async () => { fireEvent.click(screen.getByText(ru['billing.report.submit'])); });
        expect(screen.getByText(ru['billing.report.error.receiptType'])).toBeTruthy();

        fireEvent.change(file, { target: { files: [] } });
        fireEvent.change(screen.getByLabelText(ru['billing.field.bankReference']), { target: { value: 'OP-42' } });
        await act(async () => { fireEvent.click(screen.getByText(ru['billing.report.submit'])); });
        await waitFor(() => expect(onReported).toHaveBeenCalledWith({ id: 'p1', status: 'pending' }));
        const body = calls[0].init?.body as FormData;
        expect(body.get('bank_reference')).toBe('OP-42');
        expect(body.get('method')).toBe('bank_transfer');
    });
});
