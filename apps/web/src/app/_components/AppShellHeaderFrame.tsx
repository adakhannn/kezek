'use client';

import { usePathname } from 'next/navigation';

export function AppShellHeaderFrame({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

    // The shared laptop has its own bar: an invitation to sign in is the last thing it needs (docs/RECEPTION_DESK.md).
    if (pathname === '/reception') return null;

    return (
        <header
            className={`${isAdminRoute ? 'relative' : 'sticky top-0'} z-[100] border-b border-[var(--border-subtle)] bg-[var(--surface-page)] print:hidden`}
        >
            {children}
        </header>
    );
}
