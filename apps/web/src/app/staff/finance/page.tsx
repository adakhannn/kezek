// apps/web/src/app/staff/finance/page.tsx
import { FinancePage } from './components/FinancePage';

import { SectionOff } from '@/app/_components/sections/SectionOff';
import { getStaffPageContext } from '@/lib/authBiz';
import { loadSectionStates } from '@/lib/sections/businessSections';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function StaffFinancePage() {
    // Доступ проверяет layout (вход, выбор бизнеса, ошибка); без доступа страница пустая.
    const context = await getStaffPageContext();
    if (!context) return null;
    const { bizId, staffId } = context;

    // An old link or a bookmark while the owner keeps the section off; the visits are marked in «Записи» then.
    if ((await loadSectionStates(bizId)).finance === 'off') return <div className="px-4 py-6 lg:px-8 lg:py-8"><SectionOff section="finance" /></div>;

    return <FinancePage showHeader={true} viewScope={`${bizId}:${staffId}`} />;
}


