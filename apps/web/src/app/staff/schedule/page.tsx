// apps/web/src/app/staff/schedule/page.tsx
import ExplicitStaffSchedule from './ExplicitStaffSchedule';

import { getT } from '@/app/_components/i18n/server';
import { getStaffPageContext } from '@/lib/authBiz';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Branch = { id: string; name: string; is_active: boolean };

export default async function StaffSchedulePage() {
    // The layout shows sign-in, the business chooser or the error; the page renders nothing then.
    const context = await getStaffPageContext();
    if (!context) return null;
    const { supabase, bizId } = context;

    // Филиалы бизнеса
    const { data: branches, error: eBranches } = await supabase
        .from('branches')
        .select('id,name,is_active')
        .eq('biz_id', bizId)
        .order('name');

    if (eBranches) {
        const t = await getT();
        return <main className="p-6 text-[var(--status-danger-text)]">{t('staff.schedule.error.branches', 'Ошибка филиалов:')} {eBranches.message}</main>;
    }

    const activeBranches: Branch[] = (branches ?? []).filter((b): b is Branch => b.is_active === true);

    return <ExplicitStaffSchedule branches={activeBranches} daysOff={dayOffPicksEnabled()} />;
}
