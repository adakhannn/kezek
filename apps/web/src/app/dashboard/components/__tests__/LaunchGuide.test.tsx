/**
 * @jest-environment jsdom
 */

import { act, fireEvent, render, screen } from '@testing-library/react';

import { LaunchGuide } from '../LaunchGuide';
import { isLaunching, setLaunching } from '../launchMode';

import { launchChecklist } from './launchFixture';

import { ru } from '@/app/_components/i18n/dictionaries';
import { pagesChanged, type PagesChange } from '@/lib/pagesChanged';

let mockPathname = '/dashboard/branches';
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname, useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru' as const, t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key }),
}));

const BIZ = '11111111-1111-4111-8111-111111111111';
const answer = (checklist: unknown) => ({ ok: true, json: async () => ({ ok: true, data: { launchChecklist: checklist } }) });

/** A save, and the time the guide waits for the last tick of a list. */
async function save(change?: PagesChange) {
    act(() => pagesChanged(change));
    await act(async () => { await jest.advanceTimersByTimeAsync(700); });
}

describe('LaunchGuide', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        window.localStorage.clear();
        mockPathname = '/dashboard/branches';
        global.fetch = jest.fn().mockResolvedValue(answer(launchChecklist('noStaff')));
    });
    afterEach(() => jest.useRealTimers());

    test('a working business is left alone: nothing is asked and nothing is shown', async () => {
        render(<LaunchGuide bizId={BIZ} />);
        await save();
        expect(global.fetch).not.toHaveBeenCalled();
        expect(screen.queryByTestId('launch-guide')).toBeNull();
    });

    test('after a save it names the next step and leads there', async () => {
        setLaunching(BIZ, true);
        const { rerender } = render(<LaunchGuide bizId={BIZ} />);
        await save();
        expect(global.fetch).toHaveBeenCalledWith('/api/dashboard/overview', expect.objectContaining({ headers: { 'x-kezek-biz-id': BIZ } }));
        expect(screen.getByRole('status').textContent).toContain('Готово. Следующий шаг: Мастера');
        expect(screen.getByRole('link', { name: 'Добавить мастера' }).getAttribute('href')).toBe('/dashboard/staff/new');
        expect(screen.queryByRole('link', { name: 'Добавить ещё услугу' })).toBeNull();

        // Neither on the page it leads to nor on the home, which shows the steps itself.
        for (const path of ['/dashboard/staff/new', '/dashboard']) {
            mockPathname = path;
            rerender(<LaunchGuide bizId={BIZ} />);
            expect(screen.queryByTestId('launch-guide')).toBeNull();
        }
    });

    test('after a service it offers one more; ticks saved in a row ask once', async () => {
        setLaunching(BIZ, true);
        mockPathname = '/dashboard/services';
        render(<LaunchGuide bizId={BIZ} />);
        act(() => { pagesChanged(); pagesChanged(); });
        await save({ added: 'service' });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('link', { name: 'Добавить ещё услугу' }).getAttribute('href')).toBe('/dashboard/services/new');
        fireEvent.click(screen.getByRole('button', { name: ru['common.closeNotification'] }));
        expect(screen.queryByTestId('launch-guide')).toBeNull();
    });

    test('the last step: clients can book, the link is on the home, and the guide is over', async () => {
        setLaunching(BIZ, true);
        mockPathname = '/dashboard/staff/new';
        (global.fetch as jest.Mock).mockResolvedValue(answer(launchChecklist('ready')));
        render(<LaunchGuide bizId={BIZ} />);
        await save();
        expect(screen.getByRole('status').textContent).toContain('Готово! Клиенты могут записаться');
        expect(screen.getByRole('link', { name: 'Показать ссылку' }).getAttribute('href')).toBe('/dashboard');
        expect(isLaunching(BIZ)).toBe(false);
        await save();
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('a failed read says nothing and tries again after the next save', async () => {
        setLaunching(BIZ, true);
        (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        render(<LaunchGuide bizId={BIZ} />);
        await save();
        expect(screen.queryByTestId('launch-guide')).toBeNull();
        expect(isLaunching(BIZ)).toBe(true);
        await save();
        expect(screen.getByTestId('launch-guide')).toBeTruthy();
    });
});
