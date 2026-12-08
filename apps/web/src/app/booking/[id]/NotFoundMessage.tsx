'use client';

import Link from 'next/link';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

export default function NotFoundMessage({ id }: { id: string }) {
    const { t } = useLanguage();

    return (
        <>
            <div className="text-[var(--status-danger)]">
                {t('booking.notFound', 'Booking not found')}
            </div>
            <div className="text-sm text-[var(--text-secondary)]">
                ID: {id}
            </div>
            <Link href="/" className="inline-flex min-h-11 items-center text-[var(--accent-text)] underline">
                {t('booking.goHome', 'Go to home')}
            </Link>
        </>
    );
}

