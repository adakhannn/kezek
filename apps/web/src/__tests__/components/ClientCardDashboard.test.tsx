/** @jest-environment jsdom */
/**
 * «Клиенты» and the client card of the business dashboard (client card step 1): the list states, the card in the
 * business time zone with the standard statuses, the key kept out of the address bar, no analytics from the browser
 * (the server records client_card_opened), and the entries from a booking and a sold package.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { clientsEn } from '@/app/_components/i18n/dictionaries/clients.en';
import { clientsKy } from '@/app/_components/i18n/dictionaries/clients.ky';
import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientCardDialog } from '@/app/dashboard/clients/ClientCardDialog';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import ClientsPageClient from '@/app/dashboard/clients/ClientsPageClient';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';
import SoldPackagesListClient from '@/app/dashboard/visit-packages/SoldPackagesListClient';
import { trackEvent } from '@/lib/analyticsTrackEvent';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/components/BusinessTimeZoneContext', () => ({ useBusinessTimeZone: () => 'Asia/Bishkek' }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ trackEvent: jest.fn(async () => undefined) }));

// The visits of the card are of November 2026, the next one is on 20 December.
holdDate('2026-12-12T06:00:00Z');

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const ACCOUNT = '123e4567-e89b-42d3-a456-426614174001';
const dictionaries = { ru: clientsRu, ky: clientsKy, en: clientsEn } as const;

function useLocale(locale: 'ru' | 'ky' | 'en') {
    const dictionary = dictionaries[locale] as Record<string, string>;
    jest.mocked(useLanguage).mockReturnValue({
        locale,
        t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key,
    } as unknown as ReturnType<typeof useLanguage>);
}

const visit = (over: Record<string, unknown>) => ({
    bookingId: 'b-1', startAt: '2026-11-27T13:00:00Z', endAt: '2026-11-27T14:00:00Z', status: 'paid',
    branchName: 'Центр', staffName: 'Айгуль', services: ['Стрижка'], amount: 1200, paidByPackage: false,
    rating: null, shiftNote: null, ...over,
});

const card = {
    ok: true,
    timezone: 'Asia/Bishkek',
    client: { key: `a:${ACCOUNT}`, kind: 'account', name: 'Жылдыз', phone: '+996700111222', email: 'j@example.test', firstVisitAt: '2026-10-01T04:00:00Z' },
    summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 3, noShows: 1, cancellations: 1, spent: 9200, favoriteStaffName: 'Айгуль', favoriteServiceName: 'Стрижка' },
    upcoming: [visit({ bookingId: 'b-up', startAt: '2026-12-20T05:00:00Z', status: 'confirmed', amount: null })],
    history: [
        visit({ bookingId: 'b-1', rating: 5, shiftNote: 'Любит короткие' }),
        visit({ bookingId: 'b-2', startAt: '2026-11-20T13:00:00Z', status: 'no_show', amount: null }),
        visit({ bookingId: 'b-3', startAt: '2026-11-10T13:00:00Z', status: 'cancelled', amount: null }),
        visit({ bookingId: 'b-4', startAt: '2026-11-01T13:00:00Z', status: 'paid', amount: 0, paidByPackage: true }),
    ],
    historyTotal: 5,
    packages: [{ id: 'p-1', planName: '5 стрижек', remaining: 2, total: 5, validUntil: '2027-01-31' }],
};

function respond(status: number, body: unknown) {
    return Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
}

const fetchMock = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    useLocale('ru');
    global.fetch = fetchMock as unknown as typeof fetch;
    window.history.replaceState(null, '', '/dashboard/clients');
});

describe('client card dialog', () => {
    test('shows the card in the business time zone with the standard statuses and sends the role only', async () => {
        fetchMock.mockImplementation(() => respond(200, card));
        render(<ClientCardDialog bizId={BIZ} clientKey={`a:${ACCOUNT}`} onClose={jest.fn()} />);

        const body = await screen.findByTestId('client-card');
        // 13:00Z is 19:00 in Bishkek (UTC+6).
        expect(within(body).getByText('27 нояб. • 19:00')).toBeTruthy();
        expect(within(body).getAllByText(clientsRu['clients.status.paid']).length).toBeGreaterThan(0);
        expect(within(body).getByText(clientsRu['clients.status.no_show'])).toBeTruthy();
        expect(within(body).getByText(clientsRu['clients.status.cancelled'])).toBeTruthy();
        expect(within(body).getByText(clientsRu['clients.status.confirmed'])).toBeTruthy();
        expect(body.textContent).not.toMatch(/Оплачено|Paid/);
        expect(within(body).getByText('С аккаунтом')).toBeTruthy();
        expect(within(body).getByText('Клиент с 1 окт.')).toBeTruthy();
        expect(within(body).getByText('пакет')).toBeTruthy();
        expect(within(body).getByText('Заметка смены: Любит короткие')).toBeTruthy();
        expect(within(body).getByLabelText('Оценка 5 из 5')).toBeTruthy();
        expect(within(body).getByText(/осталось 2 из 5, до 31 янв\./)).toBeTruthy();
        expect(within(body).getByText(clientsRu['clients.card.history.hint'])).toBeTruthy();
        expect(within(body).getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toBe('https://wa.me/996700111222');
        expect(within(body).getByRole('link', { name: 'Позвонить' }).getAttribute('href')).toBe('tel:+996700111222');

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('/api/dashboard/clients/card');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ bizId: BIZ, key: `a:${ACCOUNT}`, historyLimit: 50, historyOffset: 0 });
        expect(window.location.href).not.toContain(ACCOUNT);
        expect(trackEvent).not.toHaveBeenCalled();
    });

    test('«Показать ещё» appends the next page of the history once per visit', async () => {
        fetchMock
            .mockImplementationOnce(() => respond(200, card))
            // b-4 moved to the next page while reading: it is shown once
            .mockImplementationOnce(() => respond(200, { ...card, history: [visit({ bookingId: 'b-4' }), visit({ bookingId: 'b-5', startAt: '2026-10-01T04:00:00Z' })] }));
        render(<ClientCardDialog bizId={BIZ} clientKey={`a:${ACCOUNT}`} onClose={jest.fn()} />);
        await screen.findByTestId('client-card');
        expect(screen.getAllByTestId('client-card-visit')).toHaveLength(5);

        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' })); });
        await waitFor(() => expect(screen.getAllByTestId('client-card-visit')).toHaveLength(6));
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).historyOffset).toBe(4);
        expect(screen.queryByRole('button', { name: 'Показать ещё' })).toBeNull();
        expect(trackEvent).not.toHaveBeenCalled();
    });

    test.each([
        [403, { ok: false, error: 'forbidden' }, 'Нет доступа к этому клиенту'],
        [404, { ok: false, error: 'not_found' }, 'Клиент не найден'],
        [400, { ok: false, error: 'validation' }, 'Клиент не найден'],
    ])('a %s answer is a plain state without a retry', async (status, body, text) => {
        fetchMock.mockImplementation(() => respond(status, body));
        render(<ClientCardDialog bizId={BIZ} clientKey="p:+996555123456" onClose={jest.fn()} />);
        expect(await screen.findByText(text)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
        expect(trackEvent).not.toHaveBeenCalled();
    });

    test('a network failure offers a retry', async () => {
        fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline'))).mockImplementationOnce(() => respond(200, card));
        render(<ClientCardDialog bizId={BIZ} clientKey={`a:${ACCOUNT}`} onClose={jest.fn()} />);
        const retry = await screen.findByRole('button', { name: 'Повторить' });
        await act(async () => { fireEvent.click(retry); });
        expect(await screen.findByTestId('client-card')).toBeTruthy();
    });

    describe('«Продать пакет»', () => {
        const inCabinet = (biz: string, key = `a:${ACCOUNT}`) => render(
            <DashboardBizProvider bizId={biz}><ClientCardDialog bizId={BIZ} clientKey={key} onClose={jest.fn()} /></DashboardBizProvider>,
        );
        const plan = { id: 'plan-1', name_ru: '5 стрижек', visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 0, price: 4000, branch_ids: null, is_active: true };

        test('sells to the account of the card and shows the package at once', async () => {
            const sold = { ...card, packageSale: 'ready', packages: [...card.packages, { id: 'p-2', planName: '5 стрижек', remaining: 5, total: 5, validUntil: '2027-02-01' }] };
            let cards = 0;
            fetchMock.mockImplementation((url: string) => {
                if (url === '/api/dashboard/clients/card') { cards += 1; return respond(200, cards === 1 ? { ...card, packageSale: 'ready' } : sold); }
                if (url === '/api/dashboard/visit-package-plans') return respond(200, { ok: true, data: { plans: [plan] } });
                if (url === '/api/dashboard/branches/list') return respond(200, { ok: true, data: [{ id: 'br-1', name: 'Центр' }] });
                return respond(200, { ok: true, data: { package: { id: 'p-2' } } });
            });
            inCabinet(BIZ);
            fireEvent.click(await screen.findByTestId('client-card-sell-package'));
            const sale = await screen.findByRole('dialog', { name: 'Продать пакет визитов' });
            await within(sale).findByTestId('sell-package-plan');
            await act(async () => { fireEvent.click(within(sale).getByRole('button', { name: 'Продать пакет' })); });

            const request = fetchMock.mock.calls.find(([url]) => url === `/api/dashboard/clients/${ACCOUNT}/visit-packages`);
            expect(JSON.parse(request[1].body)).toMatchObject({ plan_id: 'plan-1', expected_price: 4000, client_phone: '+996700111222' });
            await waitFor(() => expect(screen.getAllByTestId('client-card-package')).toHaveLength(2));
            expect(screen.queryByRole('dialog', { name: 'Продать пакет визитов' })).toBeNull();
        });

        test('a guest gets the reason instead of the button; nothing on sale or another business: neither', async () => {
            fetchMock.mockImplementation(() => respond(200, { ...card, packageSale: 'account_needed', packages: [], client: { ...card.client, key: 'p:+996700111222', kind: 'guest' } }));
            const guest = inCabinet(BIZ, 'p:+996700111222');
            expect((await screen.findByTestId('client-card-no-packages')).textContent).toBe(clientsRu['clients.card.packages.accountNeeded']);
            expect(screen.queryByTestId('client-card-sell-package')).toBeNull();
            guest.unmount();

            fetchMock.mockImplementation(() => respond(200, { ...card, packageSale: null, packages: [] }));
            const none = inCabinet(BIZ);
            await screen.findByTestId('client-card');
            expect(screen.queryByTestId('client-card-sell-package')).toBeNull();
            expect(screen.queryByText(clientsRu['clients.card.packages.title'])).toBeNull();
            none.unmount();

            fetchMock.mockImplementation(() => respond(200, { ...card, packageSale: 'ready' }));
            inCabinet('123e4567-e89b-42d3-a456-426614174099');
            await screen.findByTestId('client-card');
            expect(screen.queryByTestId('client-card-sell-package')).toBeNull();
        });
    });

    test.each(['ky', 'en'] as const)('the statuses and sections are translated in %s', async (locale) => {
        useLocale(locale);
        fetchMock.mockImplementation(() => respond(200, card));
        render(<ClientCardDialog bizId={BIZ} clientKey={`a:${ACCOUNT}`} onClose={jest.fn()} />);
        const body = await screen.findByTestId('client-card');
        const dictionary = dictionaries[locale];
        expect(within(body).getByText(dictionary['clients.status.no_show'])).toBeTruthy();
        expect(within(body).getByText(dictionary['clients.card.history.title'])).toBeTruthy();
        expect(body.textContent).not.toContain('Не пришёл');
        expect(body.textContent).not.toContain('История визитов');
    });
});

describe('clients list', () => {
    const page = {
        ok: true,
        total: 2,
        items: [
            { key: `a:${ACCOUNT}`, kind: 'account', name: 'Жылдыз', phone: '+996700111222', email: null, firstVisitAt: '2026-10-01T04:00:00Z', lastVisitAt: '2026-11-27T13:00:00Z', visits: 5, noShows: 0, cancellations: 0, spent: 9200, activePackages: 1 },
            { key: 'p:+996555123456', kind: 'guest', name: null, phone: '+996555123456', email: null, firstVisitAt: '2026-11-01T04:00:00Z', lastVisitAt: null, visits: 0, noShows: 1, cancellations: 0, spent: 0, activePackages: 0 },
        ],
    };

    test('rows show name or «Без имени», the guest badge, visits and spent; a row opens the card in place', async () => {
        fetchMock.mockImplementation((url: string) => respond(200, url === '/api/dashboard/clients' ? page : card));
        render(<ClientsPageClient bizId={BIZ} />);

        const rows = await screen.findAllByTestId('client-row');
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getByText('5 визитов')).toBeTruthy();
        expect(within(rows[1]).getByText('Без имени')).toBeTruthy();
        expect(within(rows[1]).getByText('Гость')).toBeTruthy();
        // Nobody came yet: no «0 визитов» and «0 сом» after the words that already say so.
        expect(rows[1].textContent).toBe('Без имениГость+996555123456Визитов пока не было');
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ bizId: BIZ, sort: 'lastVisit', limit: 30, offset: 0 });

        await act(async () => { fireEvent.click(rows[1]); });
        await screen.findByTestId('client-card');
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).key).toBe('p:+996555123456');
        expect(window.location.href).not.toContain('996555123456');
    });

    test('an empty business and a search without matches have their own texts', async () => {
        fetchMock.mockImplementation(() => respond(200, { ok: true, total: 0, items: [] }));
        render(<ClientsPageClient bizId={BIZ} />);
        expect(await screen.findByText('Клиенты появятся после первых записей')).toBeTruthy();

        jest.useFakeTimers();
        try {
            fireEvent.change(screen.getByLabelText('Поиск клиента'), { target: { value: '0555' } });
            await act(async () => { jest.advanceTimersByTime(350); });
        } finally {
            jest.useRealTimers();
        }
        expect(await screen.findByText('Никого не нашли')).toBeTruthy();
        expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).search).toBe('0555');
    });

    test('a refusal is «Нет доступа», a failure offers a retry', async () => {
        fetchMock.mockImplementationOnce(() => respond(403, { ok: false }));
        const { unmount } = render(<ClientsPageClient bizId={BIZ} />);
        expect(await screen.findByText('Нет доступа к этому клиенту')).toBeTruthy();
        unmount();

        fetchMock.mockImplementationOnce(() => respond(500, { ok: false })).mockImplementationOnce(() => respond(200, page));
        render(<ClientsPageClient bizId={BIZ} />);
        const retry = await screen.findByRole('button', { name: 'Повторить' });
        await act(async () => { fireEvent.click(retry); });
        expect(await screen.findAllByTestId('client-row')).toHaveLength(2);
    });
});

describe('entry from a booking or a sold package', () => {
    const inDashboard = (node: React.ReactNode) => render(<DashboardBizProvider bizId={BIZ}>{node}</DashboardBizProvider>);

    test('a guest booking opens the card by its normalized phone', async () => {
        fetchMock.mockImplementation(() => respond(200, card));
        inDashboard(<ClientCardLauncher clientPhone="0555 12-34-56" clientName="Гость" />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Открыть карточку клиента: Гость' })); });
        await screen.findByTestId('client-card');
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).key).toBe('p:+996555123456');
    });

    test('an account (a sold package) has an enabled entry', () => {
        inDashboard(<ClientCardLauncher clientId={ACCOUNT} />);
        expect(screen.getByRole('button', { name: 'Карточка клиента' }).hasAttribute('disabled')).toBe(false);
    });

    test('a guest without a usable phone gets the disabled button with the reason', () => {
        inDashboard(<ClientCardLauncher clientPhone="12" />);
        const button = screen.getByRole('button', { name: 'Карточка клиента' });
        expect(button.hasAttribute('disabled')).toBe(true);
        expect(screen.getByText('Нет телефона — карточку не собрать')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('a sold package of a deleted account has no card entry and no «Нет телефона» hint', async () => {
        const sold = (id: string, clientId: string | null, name: string | null) => ({
            id, client_id: clientId, client_name: name, plan_id: 'plan-1', plan_name_ru: '5 стрижек', plan_name_ky: null, plan_name_en: null,
            kind: 'visits', discount_type: null, discount_value: null, service_id: null, service_name_ru: null, service_name_ky: null,
            service_name_en: null, branch_ids: null, visits_total: 5, remaining_visits: 3, valid_until: '2027-01-31',
            purchased_at: '2026-11-01T04:00:00Z', created_at: '2026-11-01T04:00:00Z', sale_price: 4000, payment_method: 'cash',
            branch_id: null, branch_name: null, cancelled_at: null, refund_amount: null, status: 'active',
        });
        fetchMock.mockImplementation((url: string) => respond(200, url.startsWith('/api/dashboard/visit-packages')
            ? { ok: true, data: { packages: [sold('p-1', ACCOUNT, 'Жылдыз'), sold('p-2', null, null)] } }
            : { ok: true, data: [] }));
        inDashboard(<SoldPackagesListClient />);
        expect(await screen.findByRole('button', { name: 'Открыть карточку клиента: Жылдыз' })).toBeTruthy();
        expect(screen.getAllByRole('button', { name: /Карточка клиента|Открыть карточку клиента/ })).toHaveLength(1);
        expect(screen.queryByText('Нет телефона — карточку не собрать')).toBeNull();
    });

    test('outside the business dashboard there is no entry', () => {
        render(<ClientCardLauncher clientId={ACCOUNT} />);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
