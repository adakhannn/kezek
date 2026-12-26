'use client';

import { isRankingCity } from '@shared-client/rankings';
import { sectionVisible } from '@shared-client/sections';

import BranchForm from '../BranchForm';
import DeleteBranchButton from '../DeleteBranchButton';

import BranchPromotionsPanel from './BranchPromotionsPanel';
import BranchRatingCard, { type BranchRatingWeights } from './BranchRatingCard';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { BranchScheduleEditor } from '@/components/admin/branches/BranchScheduleEditor';
import Link from '@/components/ui/IntentLink';
import type { PublicContactFields } from '@/lib/businessContacts';


type BranchSchedule = {
    day_of_week: number;
    intervals: Array<{ start: string; end: string }>;
    breaks: Array<{ start: string; end: string }>;
};

export default function EditBranchPageClient({ 
    branch, 
    isSuperAdmin,
    initialSchedule = [],
    bizId,
    bizSlug,
    bizName,
    businessContacts,
    yandexMapsApiKey,
    ratingScore,
    ratingWeights,
}: { 
    branch: { 
        id: string; 
        name: string; 
        address: string | null; 
        is_active: boolean; 
        lat: number | null; 
        lon: number | null; 
        contact_phone: string | null;
        contact_whatsapp: string | null;
        contact_email: string | null;
        website_url: string | null;
        inherit_business_contacts: boolean;
        city?: string | null;
    }; 
    isSuperAdmin: boolean;
    initialSchedule?: BranchSchedule[];
    bizId: string;
    bizSlug: string;
    bizName?: string | null;
    businessContacts?: PublicContactFields;
    yandexMapsApiKey?: string;
    ratingScore?: number | null;
    ratingWeights?: BranchRatingWeights | null;
}) {
    const { t } = useLanguage();
    const sections = useDashboardSections();

    return (
        <main className="mx-auto max-w-3xl p-4 sm:p-6 space-y-6">
            <div className="bg-[var(--surface-card)] rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <h1 className="text-2xl font-bold min-[360px]:text-3xl text-[var(--text-primary)] mb-2">
                    {t('branches.edit.title', 'Редактирование филиала')}
                </h1>
                <p className="text-[var(--text-secondary)]">
                    {t('branches.edit.subtitle', 'Управление данными филиала')}
                </p>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                    {t('branches.edit.bizContext', 'Бизнес')}: {bizName || t('branches.edit.bizDefaultName', 'Ваш бизнес в Kelchi')}
                </p>
            </div>

            <div className="bg-[var(--surface-card)] rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <BranchForm
                    initial={{
                        id: String(branch.id),
                        name: String(branch.name),
                        address: (branch.address ?? null),
                        is_active: !!branch.is_active,
                        lat: branch.lat ?? null,
                        lon: branch.lon ?? null,
                        contact_phone: branch.contact_phone ?? '',
                        contact_whatsapp: branch.contact_whatsapp ?? '',
                        contact_email: branch.contact_email ?? '',
                        website_url: branch.website_url ?? '',
                        inherit_business_contacts: branch.inherit_business_contacts !== false,
                        city: isRankingCity(branch.city) ? branch.city : null,
                    }}
                    businessContacts={businessContacts}
                    apiBase="/api/branches"
                    yandexMapsApiKey={yandexMapsApiKey}
                />
            </div>

            {/* The launch step «Укажите часы работы» opens the page here. */}
            <div id="hours" className="scroll-mt-24 bg-[var(--surface-card)] rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <BranchScheduleEditor 
                    bizId={bizId}
                    branchId={String(branch.id)}
                    initialSchedule={initialSchedule}
                    apiBase="/api/branches"
                />
                {branch.is_active ? (
                    <Link href="/dashboard/branches#closures" className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--accent-primary)] underline">
                        {t('branchClosures.link')}
                    </Link>
                ) : null}
            </div>

            {/* Объяснение рейтинга филиала */}
            {ratingWeights && (
                <BranchRatingCard score={ratingScore} weights={ratingWeights} />
            )}

            {/* Акции филиала: «Настройки → Разделы» */}
            {sectionVisible(sections, 'promotions') ? <BranchPromotionsPanel branchId={String(branch.id)} bizSlug={bizSlug} /> : null}

            {/* Опасная зона - только для суперадмина */}
            {isSuperAdmin && (
                <div className="bg-gradient-to-r from-red-50 to-orange-50 dark:from-red-900/20 dark:to-orange-900/20 border border-[var(--status-danger-border)] rounded-xl p-6 shadow-lg space-y-4">
                    <div className="flex items-center gap-3">
                        <svg className="w-6 h-6 text-[var(--status-danger-text)] flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <h3 className="text-lg font-bold text-[var(--status-danger-text)]">
                            {t('branches.danger.title', 'Опасная зона')}
                        </h3>
                    </div>
                    <p className="text-sm text-[var(--status-danger-text)] leading-relaxed">
                        {t('branches.danger.desc', 'Удаление филиала невозможно, если к нему привязаны сотрудники, услуги или брони. Сначала необходимо удалить или переместить все связанные данные.')}
                    </p>
                    <DeleteBranchButton id={String(branch.id)} />
                </div>
            )}
        </main>
    );
}

