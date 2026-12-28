/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { WorkspaceSidebarShell } from '@/app/_components/workspace/WorkspaceNavigation';

// Next.js knows which link was pressed; here the link to «Настройки» is being opened.
let mockOpening = '';
jest.mock('next/link', () => {
    const { createContext, useContext } = jest.requireActual<typeof import('react')>('react');
    const Pressed = createContext('');
    return {
        __esModule: true,
        useLinkStatus: () => ({ pending: useContext(Pressed) === mockOpening }),
        default: ({ href, children, onNavigate: _onNavigate, prefetch: _prefetch, onClick, ...rest }: {
            href: string; children: React.ReactNode; onNavigate?: unknown; prefetch?: unknown; onClick?: (event: React.MouseEvent) => void;
        }) => (
            <Pressed.Provider value={href}>
                <a href={href} {...rest} onClick={(event) => { event.preventDefault(); onClick?.(event); }}>{children}</a>
            </Pressed.Provider>
        ),
    };
});

const icon = (name: string) => <svg data-testid={`icon-${name}`} />;
const onClose = jest.fn();
const sheet = () => {
    render(
        <WorkspaceSidebarShell
            title="Бизнес"
            items={[
                { href: '/dashboard', label: 'Главная', icon: icon('home'), mobilePrimary: true, match: (path) => path === '/dashboard' },
                { href: '/dashboard/settings', label: 'Настройки', icon: icon('settings'), mobilePrimary: true },
            ]}
            pathname="/dashboard"
            isOpen
            onOpen={jest.fn()}
            onClose={onClose}
            openLabel="Открыть меню"
            closeLabel="Закрыть меню"
            navTitle="Разделы"
            moreLabel="Ещё"
        />,
    );
    return within(screen.getByRole('dialog', { name: 'Разделы' }));
};

beforeEach(() => { mockOpening = ''; onClose.mockClear(); });

test('the pressed section shows a turning ring in place of its icon, in every menu', () => {
    mockOpening = '/dashboard/settings';
    sheet();
    const pressed = screen.getAllByRole('link', { name: 'Настройки' });
    // The bar of a phone, the rail of a tablet, the panel of a computer and the sheet.
    expect(pressed).toHaveLength(4);
    for (const link of pressed) expect(link.querySelector('[data-opening]')).not.toBeNull();
    expect(screen.queryAllByTestId('icon-settings')).toHaveLength(0);
    expect(screen.getAllByTestId('icon-home')).toHaveLength(4);
});

test('the sheet stays until the section opens; the present page only closes it', () => {
    const menu = sheet();
    fireEvent.click(menu.getByRole('link', { name: 'Настройки' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(menu.getByRole('link', { name: 'Главная' }));
    expect(onClose).toHaveBeenCalledTimes(1);
});
