// apps/web/src/app/staff/finance/page.tsx
import { certificateCode } from '@shared-client/giftCertificates';

import { FinancePage } from './components/FinancePage';

import { SectionOff } from '@/app/_components/sections/SectionOff';
import { getStaffPageContext } from '@/lib/authBiz';
import { readCertificatePage } from '@/lib/giftCertificates';
import { loadSectionStates } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function StaffFinancePage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
    // Доступ проверяет layout (вход, выбор бизнеса, ошибка); без доступа страница пустая.
    const context = await getStaffPageContext();
    if (!context) return null;
    const { bizId, staffId } = context;

    // An old link or a bookmark while the owner keeps the section off; the visits are marked in «Записи» then.
    if ((await loadSectionStates(bizId)).finance === 'off') return <div className="px-4 py-6 lg:px-8 lg:py-8"><SectionOff section="finance" /></div>;

    // The master came from the QR of a gift certificate (/g/<code>): the shift opens with it at hand.
    const gift = (await searchParams)?.gift;
    const code = certificateCode(typeof gift === 'string' ? gift : null);
    const found = code ? await readCertificatePage(getServiceClient(), code, null) : null;
    const certificate = found?.state === 'active' ? { code: found.code, left: found.left, bizName: found.bizName, here: found.bizId === String(bizId) } : null;

    return <FinancePage showHeader={true} viewScope={`${bizId}:${staffId}`} certificate={certificate} />;
}


