import { certificateCode } from '@shared-client/giftCertificates';

import { GiftCertificatesClient } from './GiftCertificatesClient';

import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadSectionStates } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Подарочные сертификаты» (docs/GIFT_CERTIFICATES.md). Switched off with money left on sold ones it stays, without the sale. */
export default async function GiftCertificatesPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
    const { bizId } = await getBizContextForManagers();
    const [{ data: business }, states, params] = await Promise.all([
        getServiceClient().from('businesses').select('name').eq('id', bizId).maybeSingle<{ name: string | null }>(),
        loadSectionStates(bizId),
        searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
    ]);
    const code = certificateCode(typeof params.code === 'string' ? params.code : null);
    return (
        <SectionGate section="gift_certificates" ownPadding>
            <GiftCertificatesClient businessName={business?.name ?? ''} selling={states.gift_certificates !== 'closing'} initialSearch={code ?? ''} />
        </SectionGate>
    );
}
