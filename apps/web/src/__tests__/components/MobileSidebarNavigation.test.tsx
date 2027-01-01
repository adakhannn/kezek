/** @jest-environment jsdom */

import { BUSINESS_SECTIONS, resolveSections } from '@shared-client/sections';
import { fireEvent, render, screen } from '@testing-library/react';

import { MobileSidebar } from '@/app/dashboard/components/MobileSidebar';
import { StaffMobileSidebar } from '@/app/staff/components/StaffMobileSidebar';

const ALL_ON = resolveSections({ rows: [] });
const off = (...sections: string[]) => resolveSections({ rows: sections.map((section) => ({ section, is_on: false })) });
let mockPathname = '/';
const mockBusinessMount = jest.fn();
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string) => ru[key] ?? key }) };
});
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }));
jest.mock('@/app/dashboard/components/BusinessSwitcher', () => ({
    BusinessSwitcher: function BusinessSwitcher() {
        const { useEffect } = jest.requireActual<typeof import('react')>('react');
        useEffect(() => { mockBusinessMount(); }, []);
        return null;
    },
}));

describe.each([
    { role: 'owner', path: '/dashboard', sidebar: <MobileSidebar bizId="business-one" sections={ALL_ON} /> },
    { role: 'staff', path: '/staff', sidebar: <StaffMobileSidebar staffId="staff-one" /> },
])('$role mobile sidebar', ({ path, sidebar }) => {
    it('closes on route changes and releases the background scroll lock', () => {
        mockBusinessMount.mockClear();
        mockPathname = path;
        const { rerender } = render(<>{sidebar}</>);
        fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
        expect(document.body.style.overflow).toBe('hidden');
        const mountsBeforeNavigation = mockBusinessMount.mock.calls.length;

        mockPathname = `${path}/bookings`;
        // A fresh element emulates the rerender caused by the router hook.
        rerender(<>{sidebar.type === MobileSidebar ? <MobileSidebar bizId="business-one" sections={ALL_ON} /> : <StaffMobileSidebar staffId="staff-one" />}</>);
        expect(document.body.style.overflow).not.toBe('hidden');
        mockPathname = path;
        rerender(<>{sidebar.type === MobileSidebar ? <MobileSidebar bizId="business-one" sections={ALL_ON} /> : <StaffMobileSidebar staffId="staff-one" />}</>);
        expect(document.body.style.overflow).not.toBe('hidden');
        expect(mockBusinessMount).toHaveBeenCalledTimes(mountsBeforeNavigation);
        fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
        expect(document.body.style.overflow).toBe('hidden');
    });
});

describe('«Закупки» entries', () => {
    it.each([
        { name: 'dashboard', href: '/dashboard/supplies', sidebar: (on: boolean) => <MobileSidebar bizId="business-one" sections={resolveSections({ deployment: { supplies: on }, rows: [] })} /> },
        { name: 'staff cabinet', href: '/staff/supplies', sidebar: (on: boolean) => <StaffMobileSidebar staffId="staff-one" suppliesEnabled={on} /> },
    ])('$name: shown only while SUPPLIES_ENABLED is on', ({ href, sidebar }) => {
        mockPathname = '/';
        const { container, rerender } = render(sidebar(false));
        expect(container.querySelector(`a[href="${href}"]`)).toBeNull();
        rerender(sidebar(true));
        expect(container.querySelector(`a[href="${href}"]`)).not.toBeNull();
    });
});

describe('sections the owner switched off (docs/BUSINESS_SECTIONS.md)', () => {
    const hrefs = (container: HTMLElement) => new Set([...container.querySelectorAll('a[href^="/dashboard"]')].map((link) => link.getAttribute('href')));
    const ALWAYS = ['', '/bookings', '/clients', '/staff', '/schedule', '/role-applications', '/services', '/branches', '/settings', '/billing'].map((path) => `/dashboard${path}`);

    it('every menu item is either always there or belongs to a section', () => {
        const everything = render(<MobileSidebar bizId="business-one" sections={ALL_ON} />);
        expect(hrefs(everything.container)).toEqual(new Set([...ALWAYS, '/dashboard/finance', '/dashboard/supplies', '/dashboard/analytics', '/dashboard/assistant', '/dashboard/gift-certificates', '/dashboard/visit-packages']));
        everything.unmount();
        const nothing = render(<MobileSidebar bizId="business-one" sections={off(...BUSINESS_SECTIONS)} />);
        expect(hrefs(nothing.container)).toEqual(new Set(ALWAYS));
    });

    it('«Ресепшен» is only for the owner of a business that has it', () => {
        const { container, rerender } = render(<MobileSidebar bizId="business-one" sections={ALL_ON} />);
        expect(hrefs(container).has('/dashboard/reception')).toBe(false);
        rerender(<MobileSidebar bizId="business-one" sections={ALL_ON} reception />);
        expect(hrefs(container).has('/dashboard/reception')).toBe(true);
        expect(screen.getAllByText('Ресепшен').length).toBeGreaterThan(0);
    });

    it('the owner sees how many are hidden and where to get them back', () => {
        const { container } = render(<MobileSidebar bizId="business-one" sections={off('supplies', 'reports')} canEditSections />);
        expect(hrefs(container).has('/dashboard/settings/sections')).toBe(true);
        expect(screen.getAllByText('Ещё разделы (2)').length).toBeGreaterThan(0);
    });

    it('nothing is off: no such item', () => {
        const { container } = render(<MobileSidebar bizId="business-one" sections={ALL_ON} canEditSections />);
        expect(hrefs(container).has('/dashboard/settings/sections')).toBe(false);
    });
});
