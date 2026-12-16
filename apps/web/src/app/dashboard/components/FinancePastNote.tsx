'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';

/** Above a finance page the owner opened while the section is off: what was recorded before is only read. */
export function FinancePastNote() {
    const { t } = useLanguage();
    return (
        <div className="px-3 pt-4 sm:px-4 lg:px-8" data-testid="finance-past-note">
            <AlertBanner variant="info" message={t('sections.financePast.note')} compact />
        </div>
    );
}
