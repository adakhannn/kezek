import { certificateCode } from '@shared-client/giftCertificates';
import type { Metadata } from 'next';

import { CertificatePageView } from './CertificatePageView';

import { getServerLocale, getT } from '@/app/_components/i18n/server';
import { readCertificatePage } from '@/lib/giftCertificates';
import { logWarn } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The address is the certificate itself: it is not indexed, and no other site learns it from the referrer. */
export async function generateMetadata(): Promise<Metadata> {
    const t = getT(await getServerLocale());
    return { title: `${t('certificates.page.meta')} — Kelchi`, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

async function viewer(): Promise<string | null> {
    try {
        const { data } = await (await createSupabaseServerClient()).auth.getUser();
        return data.user?.id ?? null;
    } catch (error) {
        logWarn('GiftCertificatePage', 'The viewer was not read', { error });
        return null;
    }
}

/** What the QR of a gift certificate opens (docs/GIFT_CERTIFICATES.md): what is left, until when, the booking; a colleague goes to the shift. */
export default async function CertificatePage({ params }: { params: Promise<{ code: string }> }) {
    const known = certificateCode((await params).code);
    return <CertificatePageView certificate={known ? await readCertificatePage(getServiceClient(), known, await viewer()) : null} />;
}
