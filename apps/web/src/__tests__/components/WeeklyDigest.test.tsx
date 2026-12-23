/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { digest } from '../lib/weeklyDigest/fixtures';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getT } from '@/app/_components/i18n/server';
import { WeeklyDigestHomeCard, WeeklyDigestPanel } from '@/app/dashboard/analytics/WeeklyDigestCard';
import { WeeklyDigestSettingsForm } from '@/app/dashboard/settings/WeeklyDigestSettingsForm';
import { WeeklyDigestUnsubscribeClient } from '@/app/weekly-digest/unsubscribe/[token]/WeeklyDigestUnsubscribeClient';

/*
 * «Итоги недели» on the site (docs/digest/WEEKLY_DIGEST.md): the Reports panel, the home card, the owner's e-mail toggle
 * (read-only for a manager) and the unsubscribe page (the button posts, opening changes nothing).
 */

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const originalFetch = global.fetch;
const state = { ok: true, email_enabled: true, push_enabled: true, can_edit: true, digest };

function setup(body: Record<string, unknown>, locale: 'ru' | 'ky' | 'en' = 'ru', status = 200) {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: getT(locale) } as ReturnType<typeof useLanguage>);
    const fetchMock = jest.fn(async () => ({ ok: status < 400, status, json: async () => body }));
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}

afterEach(() => { global.fetch = originalFetch; });

describe('weekly digest on the site', () => {
    test('Reports panel: numbers with arrows, overdue clients, next week per master, the advice marked as AI', async () => {
        setup(state);
        render(<WeeklyDigestPanel />);
        expect((await screen.findByTestId('weekly-digest-turnover')).textContent).toContain('↑ 10%');
        expect(screen.getByTestId('weekly-digest-visits').textContent).toContain('↓ 12%');
        expect(screen.getByTestId('weekly-digest-turnover').textContent).toContain('за неделю до этого: 14');
        // 0 → 2: no change marker at all (a bare dash read like a broken value), only the previous week's 0.
        const noShow = screen.getByTestId('weekly-digest-no-show').textContent ?? '';
        expect(noShow).toContain('за неделю до этого: 0');
        expect(noShow).not.toMatch(/[—↑↓→]/);
        expect(screen.getByTestId('weekly-digest-lapsed').textContent).toContain('Айгуль Б. — визитов: 6');
        expect(screen.getByTestId('weekly-digest-lapsed').textContent).toContain('Всего: 5.');
        const next = screen.getByTestId('weekly-digest-next-week').textContent ?? '';
        expect(next).toContain('Записей: 18, занято 21 ч 30 мин.');
        expect(next).toContain('Азамат: записей 12, 15 ч · занято плотно');
        expect(next).toContain('Мира: записей 0, 0 мин · есть свободное время');
        expect(screen.getByTestId('weekly-digest-advice').textContent).toContain('Совет написал ИИ');
    });

    test('locked money names the plan; no digest yet explains when it comes; English texts', async () => {
        setup({ ...state, digest: { ...digest, advice: null, money: { locked: true, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: null, name_en: 'Salon' } } } }, 'en');
        const { unmount } = render(<WeeklyDigestPanel />);
        expect((await screen.findByTestId('weekly-digest-money-locked')).textContent).toBe('Revenue and visits are in the Salon plan and above.');
        expect(screen.queryByTestId('weekly-digest-turnover')).toBeNull();
        expect(screen.queryByTestId('weekly-digest-advice')).toBeNull();
        unmount();
        setup({ ...state, digest: null });
        render(<WeeklyDigestPanel />);
        expect((await screen.findByTestId('weekly-digest-empty')).textContent).toContain('в понедельник утром');
    });

    test('home card: shown only with a digest, links to Reports', async () => {
        setup(state);
        const { unmount } = render(<WeeklyDigestHomeCard />);
        expect((await screen.findByTestId('weekly-digest-more')).getAttribute('href')).toBe('/dashboard/analytics');
        unmount();
        const fetchMock = setup({ ...state, digest: null });
        const { container } = render(<WeeklyDigestHomeCard />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(container.textContent).toBe('');
    });

    test('settings: the owner switches the e-mail off with PUT; a manager sees it read-only', async () => {
        const fetchMock = setup(state);
        const { unmount } = render(<WeeklyDigestSettingsForm bizId="biz-1" />);
        const toggle = await screen.findByTestId('weekly-digest-toggle') as HTMLInputElement;
        expect(toggle.checked).toBe(true);
        fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...state, email_enabled: false }) });
        fireEvent.click(toggle);
        await waitFor(() => expect(toggle.checked).toBe(false));
        expect(fetchMock).toHaveBeenLastCalledWith('/api/dashboard/weekly-digest', expect.objectContaining({ method: 'PUT', body: '{"email_enabled":false}' }));
        unmount();
        setup({ ...state, can_edit: false }, 'ky');
        render(<WeeklyDigestSettingsForm bizId="biz-1" />);
        expect(((await screen.findByTestId('weekly-digest-toggle')) as HTMLInputElement).disabled).toBe(true);
        expect(((await screen.findByTestId('weekly-digest-push-toggle')) as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByTestId('weekly-digest-owner-only').textContent).toBe('Катты жана билдирүүнү бизнестин ээси күйгүзүп же өчүрөт.');
    });

    test('settings: «Итоги недели в приложении» sends only push_enabled', async () => {
        const fetchMock = setup(state);
        render(<WeeklyDigestSettingsForm bizId="biz-1" />);
        const push = await screen.findByTestId('weekly-digest-push-toggle') as HTMLInputElement;
        expect(push.checked).toBe(true);
        expect(screen.getByText('Итоги недели в приложении')).toBeTruthy();
        fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...state, push_enabled: false }) });
        fireEvent.click(push);
        await waitFor(() => expect(push.checked).toBe(false));
        expect(fetchMock).toHaveBeenLastCalledWith('/api/dashboard/weekly-digest', expect.objectContaining({ method: 'PUT', body: '{"push_enabled":false}' }));
        expect((screen.getByTestId('weekly-digest-toggle') as HTMLInputElement).checked).toBe(true);
    });

    test.each([403, 404, 503])('%i (no access, or the migration is not applied): the panel, home card and settings stay hidden', async (status) => {
        const fetchMock = setup({ ok: false, error: 'service_unavailable' }, 'ru', status);
        const { container } = render(<><WeeklyDigestPanel /><WeeklyDigestHomeCard /><WeeklyDigestSettingsForm bizId="biz-1" /></>);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
        await waitFor(() => expect(container.textContent).toBe(''));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a locked plan: overdue regulars and per-master load show their plan lines, never names', async () => {
        setup({ ...state, digest: { ...digest, advice: null,
            lapsed: { locked: true, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: null, name_en: 'Salon' } },
            upcoming: { ...digest.upcoming, staff: { locked: true, required_plan: { code: 'pro', name_ru: 'Сеть', name_ky: null, name_en: null } } } } });
        render(<WeeklyDigestPanel />);
        expect((await screen.findByTestId('weekly-digest-lapsed-locked')).textContent).toBe('Постоянные клиенты, которые давно не приходили, — в тарифе «Салон» и выше.');
        expect(screen.getByTestId('weekly-digest-staff-locked').textContent).toBe('Загрузка по мастерам — в тарифе «Сеть» и выше.');
        expect(screen.getByTestId('weekly-digest-next-week').textContent).toContain('Записей: 18');
        expect(screen.getByTestId('weekly-digest-panel').textContent).not.toMatch(/Айгуль|Азамат|Мира/);
    });

    test('a failed save puts the switch back', async () => {
        const fetchMock = setup(state);
        render(<WeeklyDigestSettingsForm bizId="biz-1" />);
        const toggle = await screen.findByTestId('weekly-digest-toggle') as HTMLInputElement;
        fetchMock.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ ok: false, message: 'Нельзя' }) });
        fireEvent.click(toggle);
        expect(await screen.findByText('Нельзя')).toBeTruthy();
        expect(toggle.checked).toBe(true);
    });

    test('unsubscribe page: the button posts the token; invalid and already-off links say so', async () => {
        const fetchMock = setup({ ok: true });
        const token = 'A'.repeat(43);
        const { unmount } = render(<WeeklyDigestUnsubscribeClient token={token} view={{ found: true, business_name: 'Barber X', email_enabled: true }} />);
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('weekly-digest-unsubscribe-button'));
        expect((await screen.findByTestId('weekly-digest-unsubscribe-done')).textContent).toContain('«Barber X» больше не придут на почту');
        expect(fetchMock).toHaveBeenCalledWith(`/api/weekly-digest/unsubscribe/${token}`, { method: 'POST' });
        unmount();
        const { unmount: second } = render(<WeeklyDigestUnsubscribeClient token={token} view={{ found: false }} />);
        expect(screen.getByTestId('weekly-digest-unsubscribe-invalid')).toBeTruthy();
        second();
        render(<WeeklyDigestUnsubscribeClient token={token} view={{ found: true, business_name: 'Barber X', email_enabled: false }} />);
        expect(screen.getByTestId('weekly-digest-unsubscribe-off')).toBeTruthy();
    });
});
