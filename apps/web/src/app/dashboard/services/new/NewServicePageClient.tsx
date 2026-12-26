'use client';

import type { BusinessAudience } from '@shared-client/audience';

import ServiceForm, { type ServiceMaster } from '../ServiceForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AddBranchFirst } from '@/app/dashboard/components/AddBranchFirst';

export default function NewServicePageClient({
    branches,
    masters = [],
    businessAudience = 'all',
}: {
    branches: { id: string; name: string }[];
    masters?: ServiceMaster[];
    businessAudience?: BusinessAudience;
}) {
    const { t } = useLanguage();

    return (
        <main className="mx-auto max-w-3xl p-4 sm:p-6 space-y-4">
            <h1 className="text-2xl font-semibold">
                {t('services.form.titleNew', 'Новая услуга')}
            </h1>
            {branches.length === 0 ? <AddBranchFirst /> : <ServiceForm
                initial={{
                    name_ru: '',
                    name_ky: null,
                    name_en: null,
                    duration_min: 60,
                    price_from: 0,
                    price_to: 0,
                    active: true,
                    branch_id: '',
                    // A salon usually offers a service in every branch and by every master: the owner clears what does not fit.
                    branch_ids: branches.map(({ id }) => id),
                    audience: 'all',
                    specialty: null,
                }}
                branches={branches}
                masters={masters}
                businessAudience={businessAudience}
                apiBase="/api/services"
            />}
        </main>
    );
}

