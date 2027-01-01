/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { GiftCertificatesClient } from '@/app/dashboard/gift-certificates/GiftCertificatesClient';
import { CertificatePageView } from '@/app/g/[code]/CertificatePageView';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/app/dashboard/components/DashboardBizContext', () => ({ useDashboardBizId: () => 'biz-1', useDashboardSections: () => ({ gift_certificates: 'on' }) }));
// The canvas is not there in jsdom; the picture itself is looked at in the browser run.
jest.mock('@/components/certificates/certificateDrawing', () => ({ CERTIFICATE_PICTURE: { width: 3, height: 2 }, drawCertificate: jest.fn(), drawCertificateSheet: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn(), logInfo: jest.fn() }));

const certificate = {
    id: 'c-1', code: '7KQM2X9DVT4B', version: 1, amount: 2000, left: 1300, used: 700, paymentMethod: 'cash', recipientName: 'Айгуль', giverName: 'Нурлан',
    validUntil: '2028-01-01', soldAt: '2027-01-01T10:00:00Z', branchId: null, cancelledAt: null, refundAmount: null, cancelReason: null, state: 'active',
};
const card = {
    ...certificate, soldByName: 'Айжан', inOpenShift: false,
    uses: [{ id: 'u', date: '2027-01-02', amount: 700, serviceName: 'Стрижка', price: 700, staffName: 'Бакыт' }],
    events: [{ kind: 'line', at: '2027-01-02T10:00:00Z', amount: 700, validUntil: null, actorName: null, staffName: 'Бакыт' }],
};
const nb = (text: string | null) => (text ?? '').replace(/\u00a0|\u202f/g, ' ');
let requests: Array<{ url: string; body: Record<string, unknown> | null; headers: Record<string, string> }>;
let branches: Array<{ id: string; name: string }>;
let refuse: string | null;

beforeEach(() => {
    document.cookie = 'kezek_lang=ru; path=/';
    window.localStorage.setItem('kezek_locale', 'ru');
    requests = [];
    branches = [{ id: 'b-1', name: 'Центр' }];
    refuse = null;
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> });
        const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
        if (init?.method === 'POST' && refuse) return { ok: false, status: 409, json: async () => ({ ok: false, message: refuse }) };
        if (url.includes('/branches/list')) return ok(branches);
        if (init?.method === 'POST') return ok(url.endsWith('gift-certificates') ? { replayed: false, certificate } : certificate);
        if (url.includes('/gift-certificates/c-1')) return ok(card);
        return ok({ items: url.includes('finished=1') ? [] : [certificate], hasMore: false, owed: 1300, active: 1, finished: 0 });
    }) as unknown as typeof fetch;
});
const show = (props: Partial<Parameters<typeof GiftCertificatesClient>[0]> = {}) =>
    render(<LanguageProvider><GiftCertificatesClient businessName="Пример" selling initialSearch="" {...props} /></LanguageProvider>);
const sales = () => requests.filter((request) => request.body && request.url.endsWith('/gift-certificates'));

test('the list says what is owed and what is left', async () => {
    show();
    const row = await screen.findByTestId('certificate-row');
    expect(nb(screen.getByTestId('certificates-owed').textContent)).toContain('1 300 сом');
    expect(nb(row.textContent)).toContain('Айгуль');
    expect(nb(row.textContent)).toContain('1 300 сом');
    expect(nb(row.textContent)).toContain('7KQM-2X9D-VT4B');
});

test('selling: one key for one certificate, another after a change', async () => {
    refuse = 'Нет связи с базой';
    show();
    fireEvent.click(await screen.findByTestId('certificate-new'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Кому'), { target: { value: 'Айгуль' } });
    const sell = within(dialog).getByTestId('certificate-sell');
    expect(nb(sell.textContent)).toContain('Продать за 2 000 сом');
    fireEvent.click(sell);
    await screen.findByText('Нет связи с базой');
    fireEvent.click(sell);
    await waitFor(() => expect(sales()).toHaveLength(2));
    await waitFor(() => expect((sell as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(within(dialog).getByLabelText('Кому'), { target: { value: 'Нурай' } });
    refuse = null;
    fireEvent.click(sell);
    await screen.findByText('Сертификат готов');
    const keys = sales().map((request) => request.headers['Idempotency-Key']);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(sales()[2].body).toEqual({ amount: 2000, paymentMethod: 'cash', branchId: null, recipientName: 'Нурай', giverName: null });
});

test('an own sum must be whole, and with several branches one is chosen', async () => {
    branches = [{ id: 'b-1', name: 'Центр' }, { id: 'b-2', name: 'Юг' }];
    show();
    fireEvent.click(await screen.findByTestId('certificate-new'));
    const dialog = await screen.findByRole('dialog');
    const branch = await within(dialog).findByLabelText('Какой филиал принял деньги');
    const sell = within(dialog).getByTestId('certificate-sell');
    expect((sell as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(branch, { target: { value: 'b-2' } });
    expect((sell as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Своя сумма' }));
    expect((sell as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Сумма, сом'), { target: { value: '1 500' } });
    fireEvent.click(sell);
    await waitFor(() => expect(sales()).toHaveLength(1));
    expect(sales()[0].body).toMatchObject({ amount: 1500, branchId: 'b-2' });
});

test('the card: uses, and a refund of exactly what the owner saw', async () => {
    show();
    fireEvent.click(await screen.findByTestId('certificate-row'));
    const left = await screen.findByTestId('certificate-left');
    expect(nb(left.textContent)).toBe('Осталось 1 300 сом из 2 000 сом');
    expect(screen.getByText('Стрижка')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть деньги' }));
    const record = screen.getByRole('button', { name: 'Записать возврат' });
    expect((record as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Передумали' } });
    fireEvent.click(record);
    await waitFor(() => expect(requests.find((request) => request.url.endsWith('/cancel'))?.body).toEqual({ version: 1, reason: 'Передумали', expectedRefund: 1300 }));
});

test('switched off with money left: no sale, the way to switch it on', async () => {
    show({ selling: false });
    await screen.findByTestId('certificate-row');
    expect(screen.queryByTestId('certificate-new')).toBeNull();
    expect(screen.getByTestId('certificates-closing')).toBeTruthy();
});

describe('the page behind the QR', () => {
    const page = { ...certificate, bizId: 'b', bizName: 'Пример', bizSlug: 'primer', staffId: null, manager: false } as unknown as NonNullable<Parameters<typeof CertificatePageView>[0]['certificate']>;
    const view = (value: Parameters<typeof CertificatePageView>[0]['certificate']) => render(<LanguageProvider><CertificatePageView certificate={value} /></LanguageProvider>);

    test('a guest sees the remainder and books; nothing of the team', () => {
        view(page);
        expect(nb(screen.getByTestId('certificate-page-left').textContent)).toBe('1 300 сом');
        expect(screen.getByRole('link', { name: 'Записаться' }).getAttribute('href')).toBe('/b/primer');
        expect(screen.queryByTestId('certificate-page-team')).toBeNull();
    });
    test('a master goes to the shift with the code, the owner to the card', () => {
        view({ ...page, staffId: 's', manager: true });
        expect(screen.getByRole('link', { name: 'Списать в смене' }).getAttribute('href')).toBe('/staff/finance?gift=7KQM2X9DVT4B');
        expect(screen.getByRole('link', { name: 'Открыть в кабинете' }).getAttribute('href')).toBe('/dashboard/gift-certificates?code=7KQM2X9DVT4B');
    });
    test.each([['expired', /Срок закончился 01\.01\.2028/], ['used', /использован полностью/], ['cancelled', /не действует/]] as const)('%s: said plainly, no QR to pay with', (state, text) => {
        view({ ...page, state, staffId: 's' });
        expect(screen.getByText(text)).toBeTruthy();
        expect(screen.queryByTestId('certificate-picture')).toBeNull();
        expect(screen.queryByTestId('certificate-page-team')).toBeNull();
    });
    test('an unknown code', () => {
        view(null);
        expect(screen.getByText('Такого сертификата нет')).toBeTruthy();
    });
});
