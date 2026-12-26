'use client';

import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { TickList } from '@/components/ui/TickList';
import { saveServiceMaster } from '@/lib/serviceMasterClient';
import { supabase } from '@/lib/supabaseClient';

type Master = { id: string; full_name: string };

/** The masters of the branch who do this service; every tick is saved at once. */
export default function ServiceMastersEditor({
    serviceId,
    serviceBranchId,
    branchName,
}: {
    serviceId: string;
    serviceBranchId: string;
    /** Of a service in several branches: whose masters these are. */
    branchName?: string;
}) {
    const { t } = useLanguage();
    /** null while loading. */
    const [masters, setMasters] = useState<Master[] | null>(null);
    const [allowed, setAllowed] = useState<ReadonlySet<string>>(new Set());
    const [loadFailed, setLoadFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [saveError, setSaveError] = useState<string | null>(null);

    useEffect(() => {
        let ignore = false;
        void Promise.all([
            supabase.from('staff').select('id,full_name').eq('branch_id', serviceBranchId).eq('is_active', true).order('full_name'),
            supabase.from('service_staff').select('staff_id').eq('service_id', serviceId),
        ]).then(([team, links]) => {
            if (ignore) return;
            setLoadFailed(Boolean(team.error ?? links.error));
            setMasters(team.data ?? []);
            setAllowed(new Set((links.data ?? []).map((row) => row.staff_id as string)));
        });
        return () => {
            ignore = true;
        };
    }, [serviceId, serviceBranchId, attempt]);

    async function toggle(staffId: string, enabled: boolean) {
        const message = await saveServiceMaster(serviceId, staffId, enabled, t('audience.saveError', 'Не удалось сохранить выбор. Попробуйте ещё раз.'));
        setSaveError(message);
        if (message) return;
        setAllowed((current) => new Set(enabled ? [...current, staffId] : [...current].filter((id) => id !== staffId)));
    }

    if (loadFailed) return <LoadFailedNotice onRetry={() => { setLoadFailed(false); setMasters(null); setAttempt((count) => count + 1); }} />;
    if (masters === null) return <p role="status" className="text-sm text-[var(--text-muted)]">{t('services.masters.loading', 'Загрузка…')}</p>;
    if (masters.length === 0) return <p className="text-sm text-[var(--text-muted)]">{t('services.masters.empty', 'В этом филиале нет активных сотрудников.')}</p>;
    return (
        <TickList
            label={branchName ? t('services.masters.ofBranch').replace('{name}', () => branchName) : t('services.masters.label')}
            hint={t('services.masters.hint')}
            items={masters.map(({ id, full_name }) => ({ id, title: full_name }))}
            ticked={allowed}
            change={([id], on) => void toggle(id, on)}
            all={false}
            error={saveError ?? undefined}
        />
    );
}
