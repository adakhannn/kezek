'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

/** The first block of the settings: the way to «Разделы» (docs/BUSINESS_SECTIONS.md). */
export function SectionsSettingsCard() {
    const { t } = useLanguage();
    return (
        <Card variant="elevated" padding="lg" data-testid="sections-settings-card" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
                <h2 className="type-section-title text-[var(--text-primary)]">{t('sections.title')}</h2>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('sections.cardDescription')}</p>
            </div>
            <Link href="/dashboard/settings/sections" className={buttonStyles({ variant: 'outline', className: 'shrink-0' })}>{t('sections.open')}</Link>
        </Card>
    );
}
