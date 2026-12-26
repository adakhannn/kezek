/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';

import { getT } from '@/app/_components/i18n/server';
import BranchForm from '@/app/dashboard/branches/BranchForm';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';
import { BusinessAudienceSettingsForm } from '@/app/dashboard/settings/BusinessAudienceSettingsForm';
import { BusinessContactSettingsForm } from '@/app/dashboard/settings/BusinessContactSettingsForm';
import { BusinessCoverSettingsForm } from '@/app/dashboard/settings/BusinessCoverSettingsForm';
import { BusinessProfileSettingsForm } from '@/app/dashboard/settings/BusinessProfileSettingsForm';
import { BusinessTimeZoneSettingsForm } from '@/app/dashboard/settings/BusinessTimeZoneSettingsForm';
import { ClientAssistantSettingsForm } from '@/app/dashboard/settings/ClientAssistantSettingsForm';
import { RankingOptOutSettingsForm } from '@/app/dashboard/settings/RankingOptOutSettingsForm';
import { ReturnReminderSettingsForm } from '@/app/dashboard/settings/ReturnReminderSettingsForm';
import { ReviewRequestSettingsForm } from '@/app/dashboard/settings/ReviewRequestSettingsForm';
import { ShiftLocationSettingsForm } from '@/app/dashboard/settings/ShiftLocationSettingsForm';
import { WalkInQueueSettingsForm } from '@/app/dashboard/settings/WalkInQueueSettingsForm';
import { WeeklyDigestSettingsForm } from '@/app/dashboard/settings/WeeklyDigestSettingsForm';
import { SelfStaffButton } from '@/app/dashboard/staff/SelfStaffButton';
import VisitPackagePlanForm from '@/app/dashboard/visit-packages/VisitPackagePlanForm';

/*
 * B-016: another tab switched the current business after the form was opened. Every form names its own business, the
 * server answers 409 business_mismatch, and the form shows that text and never «Сохранено».
 */
const mockT = getT('ru');
const mockPush = jest.fn();
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: mockT }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: mockPush }) }));
jest.mock('@/components/admin/branches/BranchMapPickerYandex', () => ({ __esModule: true, default: () => null }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const TEXT = 'Открыт другой бизнес. Обновите экран и повторите.';
const originalFetch = global.fetch;
let fetchMock: jest.Mock;

/** Reads answer `loaded`; every write is refused with the 409. `null`: reads are refused too. */
function serve(loaded: unknown) {
    fetchMock = jest.fn(async (_url: string, init?: RequestInit) => (loaded && (init?.method ?? 'GET') === 'GET'
        ? reply(200, loaded) : reply(409, { ok: false, error: 'business_mismatch', message: TEXT })));
    global.fetch = fetchMock as unknown as typeof fetch;
}
function reply(status: number, body: unknown) {
    return { ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
}
const bizOf = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.['x-kezek-biz-id'];

beforeEach(() => { mockPush.mockClear(); serve(null); });
afterEach(() => { global.fetch = originalFetch; });

const submit = () => fireEvent.submit(document.querySelector('form')!);
const click = (testId: string) => async () => { fireEvent.click(await screen.findByTestId(testId)); };
const button = (name: string | RegExp) => () => { fireEvent.click(screen.getByRole('button', { name })); };
const file = (testId: string) => () => {
    fireEvent.change(screen.getByTestId(testId), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
};
const queue = { mode: 'staff' as const, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true };
const chat = { ok: true, deployment_enabled: true, enabled: false, available: false, used: 0, quota: 0, plan_code: 'start', resets_at: '2026-12-31T19:00:00Z' };
const reminders = { ok: true, data: { settings: { enabled: true, defaultDays: 30 }, stats: { days: 30, sent: 1, booked: 1 } } };

type Case = [string, ReactElement, () => void | Promise<void>, unknown?];
const FORMS: Case[] = [
    ['contacts', <BusinessContactSettingsForm key="f" bizId={BIZ} initial={{ contact_phone: '', contact_whatsapp: '', contact_email: '', website_url: '' }} />, submit],
    ['audience', <BusinessAudienceSettingsForm key="f" bizId={BIZ} initial="all" />, submit],
    ['time zone', <BusinessTimeZoneSettingsForm key="f" bizId={BIZ} initial="Asia/Bishkek" />, submit],
    ['shift place', <ShiftLocationSettingsForm key="f" bizId={BIZ} initial={300} />, submit],
    ['rankings', <RankingOptOutSettingsForm key="f" bizId={BIZ} initial={false} />, click('ranking-opt-out')],
    ['review requests', <ReviewRequestSettingsForm key="f" bizId={BIZ} initial={true} />, click('review-requests-enabled')],
    ['queue', <WalkInQueueSettingsForm key="f" bizId={BIZ} initial={queue} />, click('walk-in-settings-save')],
    ['logo', <BusinessProfileSettingsForm key="f" bizId={BIZ} initial={{ description: 'a', logo_url: null }} />, file('business-logo-input')],
    ['description', <BusinessProfileSettingsForm key="f" bizId={BIZ} initial={{ description: 'a', logo_url: null }} />, () => {
        fireEvent.change(document.querySelector('textarea')!, { target: { value: 'b' } });
        submit();
    }],
    ['cover', <BusinessCoverSettingsForm key="f" bizId={BIZ} initial={null} />, file('business-cover-input')],
    ['cover removal', <BusinessCoverSettingsForm key="f" bizId={BIZ} initial="https://db.test/c.jpg" />, button(mockT('business.coverSettings.remove'))],
    ['return reminders', <ReturnReminderSettingsForm key="f" bizId={BIZ} />, click('return-reminders-enabled'), reminders],
    ['chat', <ClientAssistantSettingsForm key="f" bizId={BIZ} />, click('client-assistant-toggle'), chat],
    ['digest', <WeeklyDigestSettingsForm key="f" bizId={BIZ} />, click('weekly-digest-toggle'), { ok: true, email_enabled: true, push_enabled: true, can_edit: true, digest: null }],
];

const inCabinet = (node: ReactElement) => <DashboardBizProvider bizId={BIZ}>{node}</DashboardBizProvider>;
const OTHER_FORMS: Case[] = [
    ['new branch', inCabinet(<BranchForm initial={{ name: 'Центр', address: 'Ош', is_active: true }} apiBase="/api/branches" />), submit],
    ['new visit package', inCabinet(<VisitPackagePlanForm branches={[]} services={[]} initial={{
        name_ru: 'Пакет', name_ky: null, name_en: null, visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 10, service_id: null, branch_ids: null, price: null,
    }} />), submit],
    ['own staff card', inCabinet(<SelfStaffButton />), click('self-staff-button')],
];

// Every row has four values: a shorter one would make jest pass its `done` callback as the last.
test.each([...FORMS, ...OTHER_FORMS].map(([name, form, act, loaded]) => [name, form, act, loaded ?? null] as const))('%s: names its business and shows the refusal', async (_name, form, act, loaded) => {
    serve(loaded);
    render(form);
    await act();
    expect(await screen.findByText(TEXT)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Сохранено|сохранен[аы]|удалена/);
    expect(mockPush).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [, init] of fetchMock.mock.calls) expect(bizOf(init)).toBe(BIZ);
});

test.each([
    ['return reminders', <ReturnReminderSettingsForm key="f" bizId={BIZ} />],
    ['chat', <ClientAssistantSettingsForm key="f" bizId={BIZ} />],
])('%s: another business is open already at the read, the card says so', async (_name, form) => {
    render(form);
    expect(await screen.findByText(TEXT)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
});

test('B-017: queue settings that could not be read show a retry, no mode and nothing to save', async () => {
    render(<WalkInQueueSettingsForm bizId={BIZ} initial={null} />);
    expect(screen.getByText('Не удалось загрузить настройки очереди')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy();
    expect(screen.queryByTestId('walk-in-mode')).toBeNull();
    expect(screen.queryByTestId('walk-in-settings-save')).toBeNull();
    expect(document.body.textContent).not.toContain('Выключена');
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
});
