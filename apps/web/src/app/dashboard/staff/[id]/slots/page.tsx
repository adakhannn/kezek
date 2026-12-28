import { formatInTimeZone } from 'date-fns-tz';

import { StaffPageHead } from '../../StaffPageHead';

import { getT } from '@/app/_components/i18n/server';
import Client from '@/app/dashboard/staff/[id]/slots/Client';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { getBusinessTimezone } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function StaffSlotsPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const { supabase, bizId, business } = await getBizContextForManagers();
    // A server component reads the locale cookie through getT(); the client hook useLanguage()
    // cannot run here (it made this page fail to render, FE-12).
    const t = await getT();

    const [{ data: staff, error: staffError }, { data: branches, error: branchesError }, { data: svcJoin, error: svcErr }] = await Promise.all([
        // 1) сотрудник
        supabase
            .from('staff')
            .select('id, full_name, is_active, biz_id')
            .eq('id', id)
            .maybeSingle(),
        // 2) активные филиалы бизнеса
        supabase
            .from('branches')
            .select('id, name, is_active')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('name'),
        // 3) услуги, которые этот мастер реально оказывает:
        // services INNER JOIN service_staff (service_staff.is_active = true, service_staff.staff_id = staff.id)
        // + услуга активна и принадлежит этому бизнесу
        supabase
            .from('services')
            .select(
                `
        id,
        name_ru,
        duration_min,
        branch_id,
        active,
        service_staff!inner (
          staff_id,
          is_active
        )
      `
            )
            .eq('biz_id', bizId)
            .eq('active', true)
            .eq('service_staff.staff_id', id)
            .eq('service_staff.is_active', true)
            .order('name_ru'),
    ]);

    // FE-08: a failed read is an error, not "staff not found".
    if (staffError) {
        logError('StaffSlotsPage', 'Failed to load staff', { staffId: id, bizId, error: staffError });
        return <LoadFailedNotice page />;
    }

    if (!staff || String(staff.biz_id) !== String(bizId)) {
        return (
            <main className="p-6 text-[var(--status-danger-text)]">
                {t('staff.slots.notFound', 'Сотрудник не найден или нет доступа')}
            </main>
        );
    }

    if (branchesError) {
        logError('StaffSlotsPage', 'Failed to load branches', { bizId, error: branchesError });
        return <LoadFailedNotice page />;
    }

    if (svcErr) {
        logError('StaffSlotsPage', 'Failed to load services', { staffId: id, bizId, error: svcErr });
        return <LoadFailedNotice page />;
    }

    // нормализуем под Client
    const services =
        (svcJoin ?? []).map((s) => ({
            id: String(s.id),
            name: String(s.name_ru),
            duration_min: Number(s.duration_min),
            branch_id: String(s.branch_id),
        })) || [];

    const today = formatInTimeZone(new Date(), getBusinessTimezone(business?.tz), 'yyyy-MM-dd');

    return (
        <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
            <StaffPageHead back={{ href: `/dashboard/staff/${staff.id}`, label: String(staff.full_name ?? '') }} title={t('staff.detail.nav.slots', 'Свободное время')} />

            {services.length === 0 ? <AlertBanner variant="warning" title={t('staff.services.none.title')} message={t('staff.services.none.slotsHint')} /> : null}

            <Client
                bizId={bizId}
                staffId={staff.id}
                services={services}
                branches={(branches ?? []).map((b) => ({ id: String(b.id), name: String(b.name) }))}
                defaultDate={today}
                staffName={String(staff.full_name ?? '')}
            />
        </main>
    );
}
