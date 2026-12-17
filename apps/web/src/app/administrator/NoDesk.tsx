'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';

/** The account is not an administrator, or is no longer one. */
export function NoDesk() {
    const { t } = useLanguage();
    return <EmptyState title={t('administrator.none.title')} description={t('administrator.none.hint')} />;
}
