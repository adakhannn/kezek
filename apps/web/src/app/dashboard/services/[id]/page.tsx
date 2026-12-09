import { toBusinessAudience } from '@shared-client/audience';
import { notFound } from 'next/navigation';


import EditServicePageClient from './EditServicePageClient';

import { returnRemindersUiEnabled } from '@/app/_components/returnReminders/returnRemindersGate';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError, logWarn } from '@/lib/log';
import { specialtySlugOf } from '@/lib/specialtyParam';
import { getServiceClient } from '@/lib/supabaseService';


export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function EditServicePage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const { bizId, supabase } = await getBizContextForManagers();
    // Service client для обхода RLS (опционально).
    // В dev окружениях ключ может отсутствовать — тогда работаем через server client с RLS и не падаем.
    let admin = supabase;
    try {
        admin = getServiceClient();
    } catch (e) {
        logWarn('EditServicePage', 'SUPABASE_SERVICE_ROLE_KEY not set, using server client (RLS)', {
            error: e instanceof Error ? e.message : String(e),
        });
    }

    const [{ data: svc, error: svcError }, { data: branches, error: branchesError }, { data: bizRow, error: bizError }] = await Promise.all([
        admin
            .from('services')
            .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id,biz_id,audience,specialty:specialties(slug)')
            .eq('id', id)
            .eq('biz_id', bizId)
            .maybeSingle(),
        admin
            .from('branches')
            .select('id,name')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('name'),
        // «Для кого услуга» is asked only when the salon is for everyone (docs/AUDIENCE_SPLIT.md).
        admin.from('businesses').select('audience').eq('id', bizId).maybeSingle(),
    ]);

    // Логируем ошибки для отладки
    // FE-08: a failed read is an error, not "not found"; an empty branch choice would drop the
    // service from its branches on save.
    if (svcError || branchesError || bizError) {
        logError('EditServicePage', 'Error loading service or branches', { serviceId: id, svcError, branchesError, bizError });
        return <LoadFailedNotice page />;
    }

    // Проверяем, найдена ли услуга
    if (!svc) {
        logError('EditServicePage', 'Service not found', { serviceId: id });
        return notFound();
    }

    // Проверяем, принадлежит ли услуга текущему бизнесу
    if (String(svc.biz_id) !== String(bizId)) {
        logError('EditServicePage', 'Service belongs to different business', {
            serviceBizId: svc.biz_id,
            currentBizId: bizId,
            serviceId: id,
        });
        return notFound();
    }

    // Load branch copies with the same visibility as the selected management row.
    // A hidden service still needs its saved branch selection for safe editing.
    const { data: allServiceBranches, error: serviceBranchesError } = await admin
        .from('services')
        .select('branch_id')
        .eq('biz_id', bizId)
        .eq('name_ru', svc.name_ru)
        .eq('active', !!svc.active);

    if (serviceBranchesError) {
        logError('EditServicePage', 'Error loading service branch copies', { serviceId: id, error: serviceBranchesError });
        return <LoadFailedNotice page />;
    }

    // Получаем список ID филиалов, где есть эта услуга
    const serviceBranchIds = new Set(
        (allServiceBranches ?? []).map((s: { branch_id: string }) => s.branch_id),
    );

    return (
        <EditServicePageClient
            svc={{
                id: String(svc.id),
                name_ru: String(svc.name_ru),
                name_ky: svc.name_ky || null,
                name_en: svc.name_en || null,
                duration_min: Number(svc.duration_min),
                price_from: Number(svc.price_from),
                price_to: Number(svc.price_to),
                active: !!svc.active,
                branch_id: String(svc.branch_id),
                audience: toBusinessAudience(svc.audience),
                specialty: specialtySlugOf(svc),
            }}
            branches={branches || []}
            serviceBranchIds={Array.from(serviceBranchIds)}
            businessAudience={toBusinessAudience(bizRow?.audience)}
            returnReminders={returnRemindersUiEnabled()}
        />
    );
}
