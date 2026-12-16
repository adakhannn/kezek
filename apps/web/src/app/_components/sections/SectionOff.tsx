'use client';

import type { SwitchableSection } from '@shared-client/sections';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { saveSection } from './sectionsClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';

/**
 * A page of a section the owner switched off, opened by an old link, a bookmark or a message (docs/BUSINESS_SECTIONS.md).
 * ownerBizId: the business of the owner who can switch it on right here; the rest of the team reads whom to ask.
 */
export function SectionOff({ section, ownerBizId }: { section: SwitchableSection; ownerBizId?: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [saving, setSaving] = useState(false);
    const [refreshing, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);

    async function turnOn(bizId: string) {
        setSaving(true);
        setError(null);
        const result = await saveSection(bizId, section, true);
        setSaving(false);
        if (result.ok) startTransition(() => router.refresh());
        else setError(result.message ?? t('sections.saveError'));
    }

    return (
        <div className="space-y-3" data-testid="section-off">
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            <EmptyState
                title={t('sections.hidden.title').replace('{name}', t(`sections.${section}`))}
                description={ownerBizId ? t('sections.hidden.owner') : t('sections.hidden.member')}
                action={ownerBizId
                    ? <Button type="button" isLoading={saving || refreshing} onClick={() => void turnOn(ownerBizId)} data-testid="section-turn-on">{t('sections.turnOn')}</Button>
                    : undefined}
            />
        </div>
    );
}
