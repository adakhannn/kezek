/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { LanguageProvider, useLanguage } from '@/app/_components/i18n/LanguageProvider';
import ScheduleEditor from '@/components/scheduling/ScheduleEditor';

function LocaleButtons() {
    const { setLocale } = useLanguage();
    return <>{(['ru', 'en', 'ky'] as const).map(locale => <button key={locale} onClick={() => setLocale(locale)}>{locale}</button>)}</>;
}

describe('schedule weekday locale', () => {
    const originalFetch = global.fetch;
    beforeEach(() => {
        document.cookie = 'kezek_lang=ru; path=/';
        localStorage.setItem('kezek_locale', 'ru');
        global.fetch = jest.fn().mockImplementation((url: string) => Promise.resolve({
            ok: true, json: async () => ({ ok: true, data: url.includes('/time-off')
                ? { items: [], today: '2026-10-14' }
                // Like the server: a master without a schedule still gets all seven days, with no hours.
                : url.includes('draftKind')
                    ? { revision: 1, source: 'unconfigured', branchId: 'branch', days: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, { intervals: [], breaks: [] }])) }
                    : { revision: 1, timezone: 'Asia/Bishkek', today: '2026-10-14', days: [] } }),
        }));
    });
    afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

    it('switches all weekdays without relying on browser Kyrgyz ICU or writing the schedule', async () => {
        const DateTimeFormat = Intl.DateTimeFormat;
        jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((locale, options) =>
            new DateTimeFormat(locale === 'ky-KG' ? 'ru-RU' : locale, options));
        render(<LanguageProvider><LocaleButtons /><ScheduleEditor staffId="staff" homeBranchId="branch" branches={[{ id: 'branch', name: 'Филиал' }]} /></LanguageProvider>);
        await screen.findByLabelText('Понедельник: Рабочий день');
        fireEvent.click(screen.getByRole('button', { name: 'en', exact: true }));
        await screen.findByLabelText('Monday: Working day');
        fireEvent.click(screen.getByRole('button', { name: 'ky', exact: true }));
        for (const weekday of ['Дүйшөмбү', 'Шейшемби', 'Шаршемби', 'Бейшемби', 'Жума', 'Ишемби', 'Жекшемби']) {
            expect(await screen.findByLabelText(`${weekday}: Иш күнү`)).not.toBeNull();
        }
        fireEvent.click(screen.getByRole('button', { name: 'ru', exact: true }));
        await screen.findByLabelText('Понедельник: Рабочий день');
        // The only writes are of the language choice: for notifications (FE-10) and for the next visit (B-118).
        expect((global.fetch as jest.Mock).mock.calls.filter(([url]) => !['/api/profile/locale', '/api/keep-cookies'].includes(url)).every(([, options]) => !options?.method)).toBe(true);
    });

    it('keeps the loaded week across a locale switch without publishing', async () => {
        global.fetch = jest.fn().mockImplementation((url: string) => Promise.resolve({
            ok: true, json: async () => ({ ok: true, data: url.includes('/time-off')
                ? { items: [], today: '2026-10-14' }
                : url.includes('draftKind')
                    ? { revision: 1, source: 'week', branchId: 'branch', days: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, { intervals: i ? [] : [{ start: '09:00', end: '18:00' }], breaks: [] }])) }
                    : url.includes('/api/branches/') ? { schedule: [] }
                        : { revision: 1, timezone: 'Asia/Bishkek', today: '2026-10-14', days: [] } }),
        }));
        render(<LanguageProvider><LocaleButtons /><ScheduleEditor staffId="staff" homeBranchId="branch" branches={[{ id: 'branch', name: 'Филиал' }]} /></LanguageProvider>);
        await screen.findByDisplayValue('09:00');
        fireEvent.click(screen.getByRole('button', { name: 'en', exact: true }));
        await screen.findByLabelText('Monday: Working day');
        fireEvent.click(screen.getByRole('button', { name: 'ky', exact: true }));
        expect(((await screen.findByLabelText('Дүйшөмбү: Башталышы')) as HTMLInputElement).value).toBe('09:00');
        expect((screen.getByLabelText('Дүйшөмбү: Аякташы') as HTMLInputElement).value).toBe('18:00');
        // The only writes are of the language choice: for notifications (FE-10) and for the next visit (B-118).
        expect((global.fetch as jest.Mock).mock.calls.filter(([url]) => !['/api/profile/locale', '/api/keep-cookies'].includes(url)).every(([, options]) => !options?.method)).toBe(true);
    });
});
