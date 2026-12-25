'use client';

import type { BusinessAudience } from '@shared-client/audience';

import ServiceForm from '../ServiceForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AddBranchFirst } from '@/app/dashboard/components/AddBranchFirst';

export default function NewServicePageClient({
    branches,
    businessAudience = 'all',
}: {
    branches: { id: string; name: string }[];
    businessAudience?: BusinessAudience;
}) {
    const { t } = useLanguage();

    return (
        <main className="mx-auto max-w-3xl p-6 space-y-4">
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
                    // The only branch is not a choice.
                    branch_ids: branches.length === 1 ? [branches[0].id] : [],
                    audience: 'all',
                    specialty: null,
                }}
                branches={branches}
                businessAudience={businessAudience}
                apiBase="/api/services"
            />}
        </main>
    );
}

