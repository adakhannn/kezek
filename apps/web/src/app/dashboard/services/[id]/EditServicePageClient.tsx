'use client';

import type { BusinessAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import ServiceForm from '../ServiceForm';

import { ServiceReturnReminderBlock } from './ServiceReturnReminderBlock';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import ServiceMastersEditor from '@/app/dashboard/services/[id]/ServiceMastersEditor';

type SvcForClient = {
    id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean;
    branch_id: string;
    audience?: BusinessAudience;
    specialty?: SpecialtySlug | null;
};

export default function EditServicePageClient({
    svc,
    branches,
    serviceBranchIds,
    businessAudience = 'all',
    returnReminders = false,
}: {
    svc: SvcForClient;
    branches: { id: string; name: string }[];
    serviceBranchIds: string[];
    businessAudience?: BusinessAudience;
    /** RETURN_REMINDERS_ENABLED is on (the block still hides on a 503). */
    returnReminders?: boolean;
}) {
    const { t } = useLanguage();

    return (
        <div className="px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
            <h1 className="text-2xl font-bold min-[360px]:text-3xl text-[var(--text-primary)]">
                {t('services.edit.title', 'Редактирование услуги')}
            </h1>

            <div className="bg-[var(--surface-card)] rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <ServiceForm
                    initial={{
                        id: svc.id,
                        name_ru: svc.name_ru,
                        name_ky: svc.name_ky,
                        name_en: svc.name_en,
                        duration_min: svc.duration_min,
                        price_from: svc.price_from,
                        price_to: svc.price_to,
                        active: svc.active,
                        branch_id: svc.branch_id,
                        branch_ids: serviceBranchIds,
                        audience: svc.audience ?? 'all',
                        specialty: svc.specialty ?? null,
                    }}
                    branches={branches}
                    businessAudience={businessAudience}
                    apiBase="/api/services"
                />
            </div>

            {/* The launch steps and the staff pages open the page here. */}
            <div id="performers" className="scroll-mt-24 bg-[var(--surface-card)] rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-3">
                    {t('services.masters.title', 'Кто делает эту услугу')}
                </h2>
                <ServiceMastersEditor
                    serviceId={svc.id}
                    serviceBranchId={svc.branch_id}
                    branchName={serviceBranchIds.length > 1 ? branches.find(({ id }) => id === svc.branch_id)?.name : undefined}
                />
            </div>

            {/* Its own request, independent of the main form; nothing while the feature is off. */}
            {returnReminders ? <ServiceReturnReminderBlock serviceId={svc.id} /> : null}
        </div>
    );
}

