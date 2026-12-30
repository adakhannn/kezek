/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { HeaderLinks } from '@/app/_components/AuthStatusServer';
import { PhoneBar } from '@/app/_components/PhoneBar';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getT } from '@/app/_components/i18n/server';
import { hasWorkspace, type ShellRoles } from '@/lib/shellAccount';
import { getViewerAtHand } from '@/lib/viewerAtHand';

// The bar at the bottom of a phone and the links of the wide header (docs/design/CLIENT_DESIGN_DIRECTION.md §4.7, §5.1).
let pathname = '/';
jest.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('next/cache', () => ({ unstable_noStore: jest.fn() }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/app/_components/RoleAndBusinessSwitcher', () => ({ RoleAndBusinessSwitcher: () => null }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: jest.fn() }));

const CLIENT: ShellRoles = { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false };
const translate = (dictionary: object) => (key: string, fallback?: string) => (dictionary as Record<string, string>)[key] ?? fallback ?? key;

function show(path: string, roles: ShellRoles | null = null, dictionary: object = ru) {
    pathname = path;
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t: translate(dictionary) });
    const view = render(<PhoneBar roles={roles} />);
    const bar = screen.queryByRole('navigation');
    const places = bar ? within(bar).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')]) : null;
    view.unmount();
    return places;
}

describe('the bar of a phone', () => {
    test('home, the bookings and the entrance for businesses, with the present one marked', () => {
        expect(show('/')).toEqual([['Главная', '/', 'page'], ['Мои записи', '/cabinet/bookings', null], ['Для бизнеса', '/business', null]]);
        expect(show('/cabinet/profile', CLIENT)?.map(([, , current]) => current)).toEqual([null, 'page', null]);
        expect(show('/business')?.map(([, , current]) => current)).toEqual([null, null, 'page']);
    });

    test.each([
        [{ ...CLIENT, hasDashboard: true, hasStaff: true }, 'Бизнес', '/dashboard'],
        [{ ...CLIENT, hasAdministrator: true, hasStaff: true }, 'Работа', '/administrator'],
        [{ ...CLIENT, hasStaff: true }, 'Работа', '/staff'],
    ])('the last place of who works here is their cabinet: %j', (roles, label, href) => {
        expect(show('/', roles)?.[2]).toEqual([label, href, null]);
    });

    test('only where no other button stands at that place', () => {
        for (const path of ['/b/salon', '/b/salon/booking', '/booking/1', '/dashboard', '/staff', '/terms', '/map', '/cabinets', '/business/apply']) expect(show(path)).toBeNull();
    });

    test('short words in every language', () => {
        for (const dictionary of [ru, ky, en]) {
            for (const [label] of show('/', null, dictionary)!) expect(label!.length).toBeLessThanOrEqual(13);
        }
    });
});

describe('the wide header', () => {
    async function links(viewer: unknown) {
        (getViewerAtHand as jest.Mock).mockResolvedValue({ viewer });
        (getT as jest.Mock).mockResolvedValue(translate(ru));
        const view = render(<>{await HeaderLinks()}</>);
        const found = screen.queryAllByRole('link').map((link) => link.getAttribute('href'));
        view.unmount();
        return found;
    }

    test('«Для бизнеса» for who does not work here yet; nothing while the account cannot be read', async () => {
        await expect(links({ status: 'anonymous' })).resolves.toEqual(['/cabinet/bookings', '/business']);
        await expect(links({ status: 'signed-in', roles: CLIENT })).resolves.toEqual(['/cabinet/bookings', '/business']);
        await expect(links({ status: 'signed-in', roles: { ...CLIENT, hasStaff: true } })).resolves.toEqual(['/cabinet/bookings']);
        await expect(links({ status: 'unavailable' })).resolves.toEqual([]);
    });

    test('a workspace is any of the four', () => {
        expect(hasWorkspace(CLIENT)).toBe(false);
        for (const role of ['hasDashboard', 'hasAdministrator', 'hasStaff', 'hasAdmin'] as const) expect(hasWorkspace({ ...CLIENT, [role]: true })).toBe(true);
    });
});
