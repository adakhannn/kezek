'use client';

import { usePathname } from 'next/navigation';

export function AppShellHeaderFrame({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

    return (
        <header
            className={`${isAdminRoute ? 'relative' : 'sticky top-0'} z-[100] border-b border-[var(--border-subtle)] bg-[var(--surface-page)]`}
        >
            {children}
        </header>
    );
}
