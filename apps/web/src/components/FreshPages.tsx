'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

/** After a save (`pagesChanged()`) drops the pages kept for Back and Forward and reads the open one again. */
export function FreshPages() {
    const router = useRouter();
    useEffect(() => {
        const refresh = () => router.refresh();
        window.addEventListener(PAGES_CHANGED_EVENT, refresh);
        return () => window.removeEventListener(PAGES_CHANGED_EVENT, refresh);
    }, [router]);
    return null;
}
