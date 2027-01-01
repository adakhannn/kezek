'use client';

import type { SwitchableSection } from '@shared-client/sections';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { saveSection } from './sectionsClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';

/** «Включить» right where the owner meets a section that is off. */
function useTurnOn(section: SwitchableSection) {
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
    return { busy: saving || refreshing, error, turnOn };
}

/**
 * A page of a section the owner switched off, opened by an old link, a bookmark or a message (docs/BUSINESS_SECTIONS.md).
 * ownerBizId: the business of the owner who can switch it on right here; the rest of the team reads whom to ask.
 * pastHref: where the owner looks at what was recorded before («Финансы»).
 */
export function SectionOff({ section, ownerBizId, pastHref }: { section: SwitchableSection; ownerBizId?: string; pastHref?: string }) {
    const { t } = useLanguage();
    const { busy, error, turnOn } = useTurnOn(section);

    return (
        <div className="space-y-3" data-testid="section-off">
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            <EmptyState
                title={t('sections.hidden.title').replace('{name}', t(`sections.${section}`))}
                description={ownerBizId ? t('sections.hidden.owner') : t('sections.hidden.member')}
                action={ownerBizId
                    ? <Button type="button" isLoading={busy} onClick={() => void turnOn(ownerBizId)} data-testid="section-turn-on">{t('sections.turnOn')}</Button>
                    : undefined}
            />
            {pastHref ? <p className="text-center"><Link href={pastHref} className="type-label underline" data-testid="section-past">{t('sections.financePast.open')}</Link></p> : null}
        </div>
    );
}

/** «Подарочные сертификаты» off while sold ones have money left: no sale, the rest works below. */
export function CertificatesClosing({ ownerBizId }: { ownerBizId?: string }) {
    const { t } = useLanguage();
    const { busy, error, turnOn } = useTurnOn('gift_certificates');
    return (
        <div className="space-y-3" data-testid="certificates-closing">
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            <AlertBanner variant="info" title={t('certificates.closing.title')} message={t('certificates.closing.text')} />
            {ownerBizId ? (
                <Button type="button" variant="outline" isLoading={busy} onClick={() => void turnOn(ownerBizId)} data-testid="section-turn-on">{t('sections.turnOn')}</Button>
            ) : null}
        </div>
    );
}

/** «Пакеты визитов» off while clients still have visits (closing): nothing is sold, the sold ones are served below. packages: null = unread. */
export function PackagesClosing({ packages, ownerBizId }: { packages: number | null; ownerBizId?: string }) {
    const { t } = useLanguage();
    const { busy, error, turnOn } = useTurnOn('visit_packages');
    return (
        <div className="space-y-3" data-testid="packages-closing">
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            <AlertBanner
                variant="info"
                title={t('sections.closing.title')}
                message={[packages === null ? null : t('sections.closing.left').replace('{packages}', String(packages)), t('sections.closing.text')].filter(Boolean).join(' ')}
            />
            {ownerBizId ? (
                <Button type="button" variant="outline" isLoading={busy} onClick={() => void turnOn(ownerBizId)} data-testid="section-turn-on">{t('sections.turnOn')}</Button>
            ) : null}
        </div>
    );
}
