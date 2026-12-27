'use client';

import { clsx } from 'clsx';
import { usePathname } from 'next/navigation';

export function AppShellHeaderFrame({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

    // The shared laptop has its own bar: an invitation to sign in is the last thing it needs (docs/RECEPTION_DESK.md).
    if (pathname === '/reception') return null;

    // On the home page the bar is a part of the violet front and goes away with it: on a phone it leaves the room to the places.
    const isHome = pathname === '/';
    return (
        <header
            data-facade={isHome || undefined}
            className={clsx(
                isAdminRoute || isHome ? 'relative' : 'sticky top-0',
                'z-[100] print:hidden',
                !isHome && 'border-b border-[var(--border-subtle)] bg-[var(--surface-page)]',
            )}
        >
            {children}
        </header>
    );
}
