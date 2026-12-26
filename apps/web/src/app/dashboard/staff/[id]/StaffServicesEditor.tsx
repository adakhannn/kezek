'use client';

import { getServiceName } from '@shared-client/i18n';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { durationLabel } from '@/app/b/[slug]/flow/bookingFormat';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import Link from '@/components/ui/IntentLink';
import { TickList } from '@/components/ui/TickList';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { saveServiceMaster } from '@/lib/serviceMasterClient';
import { supabase } from '@/lib/supabaseClient';

type Service = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number };

/** The services of the branch this master does; every tick is saved at once. */
export default function StaffServicesEditor({ staffId, staffBranchId }: { staffId: string; staffBranchId: string }) {
    const { t, locale } = useLanguage();
    /** null while loading. */
    const [services, setServices] = useState<Service[] | null>(null);
    const [allowed, setAllowed] = useState<ReadonlySet<string>>(new Set());
    const [loadFailed, setLoadFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [saveError, setSaveError] = useState<string | null>(null);

    useEffect(() => {
        let ignore = false;
        void Promise.all([
            supabase
                .from('services')
                .select('id,name_ru,name_ky,name_en,duration_min')
                .eq('branch_id', staffBranchId)
                .eq('active', true)
                .order('name_ru'),
            supabase.from('service_staff').select('service_id').eq('staff_id', staffId),
        ]).then(([offered, links]) => {
            if (ignore) return;
            setLoadFailed(Boolean(offered.error ?? links.error));
            setServices(offered.data ?? []);
            setAllowed(new Set((links.data ?? []).map((row) => row.service_id as string)));
        });
        return () => {
            ignore = true;
        };
    }, [staffId, staffBranchId, attempt]);

    async function toggle(serviceId: string, enabled: boolean) {
        const message = await saveServiceMaster(serviceId, staffId, enabled, t('audience.saveError', 'Не удалось сохранить выбор. Попробуйте ещё раз.'));
        setSaveError(message);
        if (message) return;
        setAllowed((current) => new Set(enabled ? [...current, serviceId] : [...current].filter((id) => id !== serviceId)));
    }

    if (loadFailed) return <LoadFailedNotice onRetry={() => { setLoadFailed(false); setServices(null); setAttempt((count) => count + 1); }} />;
    if (services === null) return <p role="status" className="text-sm text-[var(--text-muted)]">{t('staff.services.loading', 'Загрузка услуг...')}</p>;
    if (services.length === 0) {
        return (
            <AlertBanner
                variant="warning"
                title={t('staff.services.empty.title', 'Нет активных услуг в этом филиале')}
                message={t('staff.services.empty.desc', 'Создайте услуги, и их можно будет отметить здесь.')}
                action={<Link href="/dashboard/services/new" className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('staff.services.empty.add')}</Link>}
            />
        );
    }
    return (
        <div className="space-y-3">
            {services.some(({ id }) => allowed.has(id)) ? null : (
                <AlertBanner variant="warning" title={t('staff.services.none.title')} message={t('staff.services.none.hint')} />
            )}
            <TickList
                label={t('staff.new.services')}
                hint={t('staff.services.hint')}
                items={services.map((service) => ({ id: service.id, title: getServiceName(service as { name_ru: string }, locale), note: durationLabel(service.duration_min, t) }))}
                ticked={allowed}
                change={([id], on) => void toggle(id, on)}
                all={false}
                error={saveError ?? undefined}
            />
        </div>
    );
}
