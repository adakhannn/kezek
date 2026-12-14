/**
 * «Итоги недели», the weekly owner digest (GET/PUT /api/dashboard/weekly-digest): the screen, the card at the top of
 * «Отчёты», the e-mail switch in the business settings, and the formatters (week range, arrows, booked time).
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import ManageReportsScreen from '../../../screens/manage/analytics/ManageReportsScreen';
import ManageWeeklyDigestScreen from '../../../screens/manage/analytics/ManageWeeklyDigestScreen';
import {
    bookedTimeText,
    changeText,
    parseWeeklyDigest,
    weekRangeLabel,
    type WeeklyDigest,
} from '../../../screens/manage/analytics/weeklyDigestData';
import { WeeklyDigestSettingsSection } from '../../../screens/manage/catalog/WeeklyDigestSettingsSection';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { createTestQueryClient } from '../../testQueryClient';
import { reportsFixture } from './reportsFixture';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));

jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ENDPOINT = '/api/dashboard/weekly-digest';
const HEADERS = { 'X-Kezek-Biz-Id': 'biz-1' };

const metric = (value: number, previous: number, change_pct: number | null) => ({ value, previous, change_pct });

function digestFixture(overrides: Partial<WeeklyDigest> = {}): WeeklyDigest {
    return {
        id: 'dg-1',
        week_start: '2026-12-07',
        week_end: '2026-12-13',
        created_at: '2026-12-14T03:00:00Z',
        tz: 'Asia/Bishkek',
        money: { locked: false, turnover: metric(15000, 13400, 12), visits: metric(13, 13, 0) },
        bookings: { total: metric(20, 18, 11), no_show: metric(1, 2, -50), cancelled: metric(3, 0, null) },
        lapsed: {
            total: 5,
            clients: [
                { name: 'Айгуль Б.', visits: 6, last_visit: '2026-10-01', days_since: 74 },
                { name: 'Нурлан К.', visits: 3, last_visit: '2026-09-20', days_since: 85 },
            ],
        },
        upcoming: {
            from: '2026-12-14',
            to: '2026-12-20',
            bookings: 25,
            booked_minutes: 750,
            staff: [
                { staff_id: 'st-1', name: 'Азамат', bookings: 18, booked_minutes: 600, level: 'busy' },
                { staff_id: 'st-2', name: 'Бакыт', bookings: 5, booked_minutes: 150, level: 'normal' },
                { staff_id: 'st-3', name: 'Чолпон', bookings: 2, booked_minutes: 45, level: 'free' },
            ],
        },
        advice: 'Во вторник у Чолпон свободно — предложите постоянным клиентам скидку на это время.',
        ...overrides,
    };
}

const answer = (digest: WeeklyDigest | null, extra: Record<string, unknown> = {}) => ({ ok: true, email_enabled: true, can_edit: true, digest, ...extra });

function mockDigest(read: () => unknown, write?: (body: unknown) => unknown) {
    api.mockImplementation(async (endpoint: string, options?: { method?: string; body?: unknown }) => {
        if (endpoint === '/me/current-business') return { ok: true };
        if (endpoint === ENDPOINT && options?.method === 'PUT') {
            if (!write) throw new Error('unexpected PUT');
            return write(JSON.parse(typeof options.body === 'string' ? options.body : '{}'));
        }
        if (endpoint === ENDPOINT) return read();
        if (endpoint.startsWith('/api/dashboard/reports')) return { ok: true, data: reportsFixture() };
        return { ok: true };
    });
}

const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
    // The digest is for the current year: no year in the dates.
    jest.setSystemTime(new Date('2026-12-14T08:00:00Z'));
});
afterEach(() => jest.useRealTimers());

describe('«Итоги недели» screen', () => {
    test('the week, money and bookings with arrows, lapsed regulars, next week per master, the advice', async () => {
        mockDigest(() => answer(digestFixture()));
        wrap(<ManageWeeklyDigestScreen />);

        expect(await screen.findByText('Неделя 7–13 дек.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(api).toHaveBeenCalledWith(ENDPOINT, { headers: HEADERS });
        expect(screen.getByLabelText(/^Выручка, 15\s000 сом, ↑ 12% к прошлой неделе$/)).toBeTruthy();
        expect(screen.getByLabelText('Визиты, 13, → 0% к прошлой неделе')).toBeTruthy();
        expect(screen.getByLabelText('Записи, 20, ↑ 11% к прошлой неделе')).toBeTruthy();
        expect(screen.getByLabelText('Не пришли, 1, ↓ 50% к прошлой неделе')).toBeTruthy();
        // No previous week to compare with: a dash, not a percentage.
        expect(screen.getByLabelText('Отмены, 3, — нет данных за прошлую неделю')).toBeTruthy();

        // Up to three regulars by first name and initial; never a phone.
        expect(screen.getByLabelText('Айгуль Б., Визитов: 6 · последний 1 октября 2026, 74 дня назад')).toBeTruthy();
        expect(screen.getByText('Нурлан К.')).toBeTruthy();
        expect(screen.getByText('Всего таких клиентов: 5')).toBeTruthy();
        expect(screen.queryByText(/\+996|\d{9}/)).toBeNull();

        // Next week: the total and each master's load; «normal» has no label.
        expect(screen.getByText('14–20 дек. · записей: 25 · 12 ч 30 мин')).toBeTruthy();
        expect(screen.getByLabelText('Азамат, Записей: 18 · 10 ч\nПочти всё время занято')).toBeTruthy();
        expect(screen.getByLabelText('Бакыт, Записей: 5 · 2 ч 30 мин')).toBeTruthy();
        expect(screen.getByLabelText('Чолпон, Записей: 2 · 45 мин\nЕсть свободное время')).toBeTruthy();

        expect(screen.getByText('Во вторник у Чолпон свободно — предложите постоянным клиентам скидку на это время.')).toBeTruthy();
        expect(screen.getByText('Написал ИИ — сверяйте цифры с отчётами.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('weekly-digest-open-reports'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageAnalytics', mockParams);
    });

    test('money not in the plan: one line naming the plan from the catalog, a way to the tariffs; no advice, no block', async () => {
        mockDigest(() => answer(digestFixture({
            money: { locked: true, required_plan: { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' } },
            advice: null,
        })));
        wrap(<ManageWeeklyDigestScreen />);

        expect(await screen.findByText('Выручка и визиты — в тарифе «Студия» и выше', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByLabelText(/^Выручка, /)).toBeNull();
        expect(screen.queryByTestId('weekly-digest-advice')).toBeNull();
        fireEvent.press(screen.getByTestId('weekly-digest-money-plans'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBilling', mockParams);
    });

    test('money locked without a plan in the catalog reads the generic line', async () => {
        mockDigest(() => answer(digestFixture({ money: { locked: true, required_plan: null }, advice: '   ' })));
        wrap(<ManageWeeklyDigestScreen />);
        expect(await screen.findByText('Выручка и визиты не входят в ваш тариф', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('weekly-digest-advice')).toBeNull();
    });

    test('no digest yet: «Первые итоги придут в понедельник утром.» with a way to the reports', async () => {
        mockDigest(() => answer(null));
        wrap(<ManageWeeklyDigestScreen />);
        expect(await screen.findByText('Первые итоги придут в понедельник утром.', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('weekly-digest-empty-reports'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageAnalytics', mockParams);
    });

    test('a failed read is an error with retry; 403 is the role notice', async () => {
        let fail = true;
        mockDigest(() => {
            if (fail) throw new ApiError('Server', 503, null);
            return answer(digestFixture());
        });
        const first = wrap(<ManageWeeklyDigestScreen />);
        expect(await screen.findByText('Не удалось загрузить итоги недели', undefined, { timeout: 5000 })).toBeTruthy();
        fail = false;
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Неделя 7–13 дек.', undefined, { timeout: 5000 })).toBeTruthy();
        first.unmount();

        mockDigest(() => { throw new ApiError('Forbidden', 403, { ok: false, error: 'forbidden' }); });
        wrap(<ManageWeeklyDigestScreen />);
        expect(await screen.findByText('Итоги недели видят владелец и управляющие бизнеса.', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('another business current on the website: the mismatch text, and retry sends this business again', async () => {
        let mismatch = true;
        mockDigest(() => {
            if (mismatch) throw new ApiError('Открыт другой бизнес', 409, { ok: false, error: 'business_mismatch' });
            return answer(digestFixture());
        });
        wrap(<ManageWeeklyDigestScreen />);
        expect(await screen.findByText('Открыт другой бизнес. Обновите экран и повторите.', undefined, { timeout: 5000 })).toBeTruthy();
        mismatch = false;
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Неделя 7–13 дек.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(api.mock.calls.filter(([endpoint]) => endpoint === '/me/current-business')).toHaveLength(2);
    });
});

describe('the «Итоги недели» card in «Отчёты»', () => {
    test('the week and the turnover with its arrow; a tap opens the digest', async () => {
        mockDigest(() => answer(digestFixture()));
        wrap(<ManageReportsScreen />);
        const card = await screen.findByTestId('reports-weekly-digest', undefined, { timeout: 5000 });
        expect(card.props.accessibilityLabel).toMatch(/^Итоги недели · 7–13 дек\., Выручка: 15\s000 сом ↑ 12%$/);
        fireEvent.press(card);
        expect(mockNavigate).toHaveBeenCalledWith('ManageWeeklyDigest', mockParams);
    });

    test('money not in the plan: bookings with their arrow instead', async () => {
        mockDigest(() => answer(digestFixture({ money: { locked: true, required_plan: null } })));
        wrap(<ManageReportsScreen />);
        const card = await screen.findByTestId('reports-weekly-digest', undefined, { timeout: 5000 });
        expect(card.props.accessibilityLabel).toBe('Итоги недели · 7–13 дек., Записи: 20 ↑ 11%');
    });

    test('no digest or a failed read: no card, the reports still load', async () => {
        mockDigest(() => answer(null));
        const first = wrap(<ManageReportsScreen />);
        expect(await screen.findByLabelText('Всего записей, 20', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('reports-weekly-digest')).toBeNull();
        first.unmount();

        mockDigest(() => { throw new ApiError('Server', 500, null); });
        wrap(<ManageReportsScreen />);
        expect(await screen.findByLabelText('Всего записей, 20', undefined, { timeout: 5000 })).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith(ENDPOINT, { headers: HEADERS }));
        expect(screen.queryByTestId('reports-weekly-digest')).toBeNull();
    });
});

describe('«Итоги недели на почту» in the business settings', () => {
    const switchState = () => screen.getByTestId('settings-weekly-digest-switch').props.accessibilityState;

    test('the owner turns it off: saved at once with PUT for the business on screen', async () => {
        mockDigest(() => answer(null), (body) => answer(null, { email_enabled: (body as { email_enabled: boolean }).email_enabled }));
        wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        expect(await screen.findByText('Итоги недели на почту', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Каждый понедельник утром — выручка, записи, кто давно не был и загрузка на неделю. Входит во все тарифы.')).toBeTruthy();
        expect(switchState()).toEqual(expect.objectContaining({ checked: true, disabled: false }));

        fireEvent.press(screen.getByTestId('settings-weekly-digest-switch'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(ENDPOINT, { method: 'PUT', body: JSON.stringify({ email_enabled: false }), headers: HEADERS }));
        await waitFor(() => expect(switchState()).toEqual(expect.objectContaining({ checked: false, disabled: false })));
    });

    test('a refused save puts the switch back and says why', async () => {
        mockDigest(() => answer(null), () => {
            throw new ApiError('Нет доступа', 403, { ok: false, error: 'forbidden', message: 'Настройку меняет только владелец' });
        });
        wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        expect(await screen.findByTestId('settings-weekly-digest-switch', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-weekly-digest-switch'));
        expect(await screen.findByText('Настройку меняет только владелец')).toBeTruthy();
        expect(switchState()).toEqual(expect.objectContaining({ checked: true }));
    });

    test('a network failure on save: the generic text and the switch back', async () => {
        mockDigest(() => answer(null, { email_enabled: false }), () => { throw new Error('Network'); });
        wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        expect(await screen.findByTestId('settings-weekly-digest-switch', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-weekly-digest-switch'));
        expect(await screen.findByText('Не удалось сохранить. Попробуйте ещё раз.')).toBeTruthy();
        expect(switchState()).toEqual(expect.objectContaining({ checked: false }));
    });

    test('can_edit false: the switch is shown but disabled, with who changes it; no PUT', async () => {
        mockDigest(() => answer(null, { can_edit: false }));
        wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        expect(await screen.findByText('Эту настройку меняет владелец бизнеса.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(switchState()).toEqual(expect.objectContaining({ checked: true, disabled: true }));
        fireEvent.press(screen.getByTestId('settings-weekly-digest-switch'));
        expect(api.mock.calls.some(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT')).toBe(false);
    });

    test('an older server (404) shows nothing; another failure shows the error with retry', async () => {
        mockDigest(() => { throw new ApiError('Not found', 404, null); });
        const first = wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        await waitFor(() => expect(api).toHaveBeenCalledWith(ENDPOINT, { headers: HEADERS }));
        expect(screen.queryByTestId('settings-weekly-digest')).toBeNull();
        first.unmount();

        let fail = true;
        mockDigest(() => {
            if (fail) throw new ApiError('Server', 503, null);
            return answer(null);
        });
        wrap(<WeeklyDigestSettingsSection bizId="biz-1" />);
        expect(await screen.findByText('Не удалось загрузить настройку итогов недели.', undefined, { timeout: 5000 })).toBeTruthy();
        fail = false;
        fireEvent.press(screen.getByTestId('settings-weekly-digest-retry'));
        expect(await screen.findByTestId('settings-weekly-digest-switch', undefined, { timeout: 5000 })).toBeTruthy();
    });
});

describe('digest formatters', () => {
    const [tRu, tKy, tEn] = (['ru', 'ky', 'en'] as const).map(createTranslate);

    test('arrows are neutral words: up, down, flat, no previous week', () => {
        expect(changeText(12, 'ru')).toBe('↑ 12%');
        expect(changeText(-5, 'ru')).toBe('↓ 5%');
        expect(changeText(0, 'ru')).toBe('→ 0%');
        expect(changeText(null, 'ru')).toBe('—');
        expect(changeText(1250, 'en')).toBe('↑ 1,250%');
    });

    test('a week inside one month and across months, in each language', () => {
        expect(weekRangeLabel('2026-12-07', '2026-12-13', 'ru')).toBe('7–13 дек.');
        expect(weekRangeLabel('2026-12-07', '2026-12-13', 'ky')).toBe('7–13-декабрь');
        expect(weekRangeLabel('2026-12-07', '2026-12-13', 'en')).toBe('Dec 7–13');
        expect(weekRangeLabel('2026-11-30', '2026-12-06', 'ru')).toBe('30 нояб.–6 дек.');
        expect(weekRangeLabel('2026-11-30', '2026-12-06', 'en')).toBe('Nov 30–Dec 6');
        expect(weekRangeLabel('2026-12-21', '2026-12-27', 'en')).toBe('Dec 21–27');
    });

    test('booked time in hours and minutes', () => {
        expect(bookedTimeText(750, tRu)).toBe('12 ч 30 мин');
        expect(bookedTimeText(600, tRu)).toBe('10 ч');
        expect(bookedTimeText(45, tRu)).toBe('45 мин');
        expect(bookedTimeText(90, tKy)).toBe('1 саат 30 мүн');
        expect(bookedTimeText(90, tEn)).toBe('1 h 30 min');
    });

    test('the parser keeps at most three lapsed clients and drops a blank advice; a non-digest is null', () => {
        const many = digestFixture({
            lapsed: { total: 9, clients: Array.from({ length: 5 }, (_, index) => ({ name: `К${index}.`, visits: 2, last_visit: '2026-10-01', days_since: 70 })) },
            advice: '  ',
        });
        const parsed = parseWeeklyDigest(many);
        expect(parsed?.lapsed.clients).toHaveLength(3);
        expect(parsed?.advice).toBeNull();
        expect(parseWeeklyDigest(null)).toBeNull();
        expect(parseWeeklyDigest({ ok: true })).toBeNull();
    });
});
