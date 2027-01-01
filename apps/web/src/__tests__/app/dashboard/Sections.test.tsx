/** @jest-environment jsdom */

import type { FinanceObligations } from '@shared-client/sections';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { BusinessSectionsEditor } from '@/app/admin/businesses/[id]/BusinessSectionsEditor';
import { PackagesClosing, SectionOff } from '@/app/_components/sections/SectionOff';
import { SectionsSettingsClient } from '@/app/dashboard/settings/sections/SectionsSettingsClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string) => ru[key] ?? key }) };
});
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

/** «Настройки → Разделы» and «Раздел выключен» on the site (docs/BUSINESS_SECTIONS.md). */
const settings = {
    ok: true,
    sections: [{ key: 'supplies', state: 'on' }, { key: 'assistant', state: 'off' }, { key: 'reports', state: 'on' }, { key: 'visit_packages', state: 'on' }, { key: 'promotions', state: 'on' }, { key: 'finance', state: 'on' }],
    features: [{ key: 'walk_in_queue', mode: 'off' }, { key: 'digest_email', on: true }, { key: 'digest_push', on: false }, { key: 'whatsapp_chat', on: false, block: 'not_connected' }],
    supplies_pending: 4,
    obligations: { packages: 4, package_clients: 3, package_visits: 11, promotions: 2, promotion_bookings: 5, certificates: 0, certificates_left: 0 },
    finance: {
        open_shifts: [], debts: [], prepaid_packages: 0, prepaid_clients: 0, prepaid_visits: 0, certificates: 0, certificates_left: 0, unfinished_visits: 2,
        advances: [{ staff_id: 's-2', name: 'Нурбек', amount: 300 }],
    } as FinanceObligations,
};
const fetchMock = jest.fn();
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
const changes = () => fetchMock.mock.calls.filter(([, init]) => init.method !== 'GET').map(([path, init]) => [path, init.method, JSON.parse(init.body)]);

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockImplementation(async () => answer(settings));
    global.fetch = fetchMock as never;
});

describe('SectionsSettingsClient', () => {
    const open = async () => {
        render(<SectionsSettingsClient bizId="biz-1" />);
        await screen.findByTestId('sections-settings');
    };

    it('asks before hiding supplies and names the waiting items; «Отмена» changes nothing', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-supplies'));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Выключить раздел «Закупки»?')).toBeTruthy();
        expect(within(dialog).getByText('Сейчас в списках пунктов: 4. Они вернутся, когда вы включите раздел.')).toBeTruthy();
        expect(within(dialog).getByText('Цена тарифа не меняется.')).toBeTruthy();
        fireEvent.click(within(dialog).getByText('Отмена'));
        expect(changes()).toEqual([]);
    });

    it('hiding the reports can stop the weekly summary too, through its own route', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-reports'));
        fireEvent.click(await screen.findByTestId('sections-digest-off'));
        fireEvent.click(screen.getByRole('button', { name: 'Выключить' }));
        await waitFor(() => expect(changes()).toEqual([
            ['/api/dashboard/sections', 'PUT', { section: 'reports', on: false }],
            ['/api/dashboard/weekly-digest', 'PUT', { email_enabled: false }],
        ]));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(mockRefresh).toHaveBeenCalled();
        expect(fetchMock.mock.calls.every(([, init]) => init.headers['x-kezek-biz-id'] === 'biz-1')).toBe(true);
    });

    it('packages: says what clients keep and how many still have visits', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-visit_packages'));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Купленные пакеты остаются у клиентов: визиты списываются как обычно, деньги можно вернуть.')).toBeTruthy();
        expect(within(dialog).getByTestId('sections-packages-left').textContent).toContain('Клиентов с неиспользованными визитами: 3, визитов осталось: 11.');
    });

    it('promotions: says what clients see, and that they do not start again by themselves', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-promotions'));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Клиенты перестанут видеть акции на странице салона, при записи и в приложении. Для тех, кто уже записался, скидки сохранятся.')).toBeTruthy();
        expect(within(dialog).getByTestId('sections-promotions-active').textContent)
            .toBe('Действующих акций: 2. Они остановятся, и сами потом не включатся: когда вернёте раздел, запустите нужные заново. Будущих записей клиентов в филиалах с акциями: 5.');
    });

    it('finance: says what is never saved and who owes the business, then switches off', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-finance'));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByTestId('sections-finance-lost').textContent)
            .toBe('Суммы визитов, чаевые и заработок мастеров за это время не сохранятся, внести их позже нельзя. В отчётах будет указано, за какие дни сумм нет.');
        expect(within(dialog).getByTestId('sections-finance-unfinished').textContent).toContain('Прошедших визитов без отметки: 2.');
        expect(within(dialog).getByTestId('sections-finance-advances').textContent).toContain('Нурбек: 300');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Выключить' }));
        await waitFor(() => expect(changes()).toEqual([['/api/dashboard/sections', 'PUT', { section: 'finance', on: false }]]));
    });

    it('finance with something open: names it with links, and asks the server for nothing', async () => {
        const owed = { ...settings.finance, prepaid_packages: 1, prepaid_visits: 4,
            open_shifts: [{ staff_id: 's-1', name: 'Азамат', date: '2026-12-16' }], debts: [{ staff_id: 's-3', name: 'Мира', is_active: false, amount: 1500 }] };
        fetchMock.mockImplementation(async () => answer({ ...settings, finance: owed }));
        await open();
        fireEvent.click(screen.getByTestId('section-switch-finance'));
        const dialog = await screen.findByTestId('finance-off-blocked');
        expect(within(dialog).getByTestId('finance-off-blocked-shifts').textContent).toContain('Азамат (16');
        expect(within(dialog).getByTestId('finance-off-blocked-debts').textContent).toContain('Мира (уже не работает): 1');
        expect(within(dialog).getByRole('link', { name: 'Записать выплату' }).getAttribute('href')).toBe('/dashboard/staff/s-3/finance/stats?payout=1500');
        expect(within(dialog).getByTestId('finance-off-blocked-prepaid').textContent).toContain('Визитов осталось: 4.');
        expect(within(dialog).getByRole('link', { name: 'Открыть пакеты' }).getAttribute('href')).toBe('/dashboard/visit-packages?tab=sold');
        fireEvent.click(screen.getByRole('button', { name: 'Понятно' }));
        expect(changes()).toEqual([]);
    });

    it('packages closing: the switch is off, the line says why the item is still in the menu', async () => {
        fetchMock.mockImplementation(async () => answer({ ...settings, sections: [{ key: 'visit_packages', state: 'closing' }] }));
        await open();
        expect((screen.getByTestId('section-switch-visit_packages') as HTMLInputElement).checked).toBe(false);
        expect(screen.getByText('Выключен. Пункт останется в меню, пока клиенты не используют купленное.')).toBeTruthy();
    });

    it('switches a section on at once, and a feature where its own settings do', async () => {
        await open();
        fireEvent.click(screen.getByTestId('section-switch-assistant'));
        await waitFor(() => expect(changes()).toEqual([['/api/dashboard/sections', 'PUT', { section: 'assistant', on: true }]]));
        await screen.findByText('Сохранено');
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'staff' } });
        await waitFor(() => expect(changes()).toContainEqual(['/api/dashboard/contact-settings', 'POST', { walkInQueue: { mode: 'staff' } }]));
        expect((screen.getByTestId('section-switch-whatsapp_chat') as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByText('Ещё не подключено.')).toBeTruthy();
    });

    it.each([['off', 'finance'], ['on', 'assistant']])('switching %s says «Сохранено» from the answer of the save, without another read', async (to, key) => {
        await open();
        const after = { ...settings, sections: settings.sections.map((row) => (row.key === key ? { ...row, state: to } : row)) };
        // A second read that never answers: the owner still learns that it was saved.
        fetchMock.mockImplementation((_path: string, init: RequestInit) => (init.method === 'PUT' ? Promise.resolve(answer(after)) : new Promise(() => undefined)));
        fireEvent.click(screen.getByTestId(`section-switch-${key}`));
        if (to === 'off') fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Выключить' }));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(screen.getByTestId<HTMLInputElement>(`section-switch-${key}`).checked).toBe(to === 'on');
        expect(screen.getByTestId<HTMLInputElement>(`section-switch-${key}`).disabled).toBe(false);
    });

    it('shows the server message of a refusal and a retry after a failed load', async () => {
        await open();
        fetchMock.mockImplementationOnce(async () => answer({ ok: false, message: 'Отказ сервера' }, false));
        fireEvent.click(screen.getByTestId('section-switch-assistant'));
        expect(await screen.findByText('Отказ сервера')).toBeTruthy();
    });

    it('another tab opened another business: says so, not «Сохранено»', async () => {
        await open();
        fetchMock.mockImplementation(async () => answer({ ok: false, error: 'business_mismatch', message: 'Открыт другой бизнес. Обновите экран и повторите.' }, false));
        fireEvent.click(screen.getByTestId('section-switch-digest_push'));
        expect(await screen.findByText('Открыт другой бизнес. Обновите экран и повторите.')).toBeTruthy();
        expect(screen.queryByText('Сохранено')).toBeNull();
        expect(screen.getByTestId('sections-settings')).toBeTruthy();
    });

    it('no queue line when the server could not read it', async () => {
        fetchMock.mockImplementation(async () => answer({ ...settings, features: settings.features.slice(1) }));
        await open();
        expect(screen.queryByTestId('section-row-walk_in_queue')).toBeNull();
        expect(screen.queryByText('Выключена')).toBeNull();
    });

    it('a failed load is an error with a retry, not switches', async () => {
        fetchMock.mockImplementation(async () => answer({ ok: false }, false));
        render(<SectionsSettingsClient bizId="biz-1" />);
        expect(await screen.findByText('Не удалось загрузить разделы. Попробуйте ещё раз.')).toBeTruthy();
        expect(screen.queryByTestId('sections-settings')).toBeNull();
    });
});

describe('the admin card', () => {
    it('asks before switching off, with the numbers the owner sees', async () => {
        render(<BusinessSectionsEditor businessId="biz-1" obligations={settings.obligations} rows={[{ section: 'promotions', isOn: true, changed: null }]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Выключить' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByTestId('sections-promotions-active').textContent).toContain('Действующих акций: 2.');
        expect(changes()).toEqual([]);
        fetchMock.mockImplementation(async () => answer({ ok: true }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Выключить' }));
        await waitFor(() => expect(changes()).toEqual([['/admin/api/businesses/biz-1/sections', 'POST', { section: 'promotions', on: false }]]));
    });
});

describe('finance in the admin card', () => {
    it('shows the reasons without links into the owner’s cabinet', async () => {
        const owed = { ...settings.finance, debts: [{ staff_id: 's-3', name: 'Мира', is_active: true, amount: 1500 }] };
        render(<BusinessSectionsEditor businessId="biz-1" obligations={null} finance={owed} rows={[{ section: 'finance', isOn: true, changed: null }]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Выключить' }));
        expect((await screen.findByTestId('finance-off-blocked-debts')).textContent).toContain('Мира: 1');
        expect(screen.queryByRole('link')).toBeNull();
        expect(changes()).toEqual([]);
    });
});

describe('PackagesClosing', () => {
    it('counts the packages left and lets the owner switch the sale on', async () => {
        render(<PackagesClosing packages={4} ownerBizId="biz-1" />);
        expect(screen.getByText(/Пакетов с неиспользованными визитами: 4\. Визиты списываются как обычно/)).toBeTruthy();
        fireEvent.click(screen.getByTestId('section-turn-on'));
        await waitFor(() => expect(changes()).toEqual([['/api/dashboard/sections', 'PUT', { section: 'visit_packages', on: true }]]));
    });

    it('an unread number is left out; a manager gets no button', () => {
        render(<PackagesClosing packages={null} />);
        expect(screen.queryByText(/Пакетов с неиспользованными/)).toBeNull();
        expect(screen.queryByTestId('section-turn-on')).toBeNull();
    });
});

describe('SectionOff', () => {
    it('the owner switches it on right there', async () => {
        render(<SectionOff section="reports" ownerBizId="biz-1" />);
        expect(screen.getByText('Раздел «Отчёты» выключен')).toBeTruthy();
        fireEvent.click(screen.getByTestId('section-turn-on'));
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(changes()).toEqual([['/api/dashboard/sections', 'PUT', { section: 'reports', on: true }]]);
    });

    it('others read whom to ask', () => {
        render(<SectionOff section="supplies" />);
        expect(screen.getByText('Попросите владельца включить раздел в «Настройки → Разделы». Если он уже работал раньше, все данные на месте.')).toBeTruthy();
        expect(screen.queryByTestId('section-turn-on')).toBeNull();
    });
});
