import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JSX } from 'react';

import BusinessInfo from './BusinessInfo';
import { BusinessNotReady } from './BusinessNotReady';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { BusinessPageViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { generateAlternates } from '@/lib/seo';

export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<Metadata> {
    const { slug } = await params;
    const locale = await getServerLocale();
    const t = getT(locale);
    const fallbackName = t('booking.seo.businessFallback', 'Бизнес');

    const data = await loadPublicBusinessPage(slug);

    if (!data) {
        const titleTemplate = t('business.seo.title');
        const descTemplate = t('business.seo.description');

        return {
            title: titleTemplate.replace('{businessName}', fallbackName),
            description: descTemplate.replace('{businessName}', fallbackName),
            alternates: generateAlternates(`/b/${slug}`),
        };
    }

    const businessName = data.biz.name || fallbackName;
    const titleTemplate = t('business.seo.title');
    const descTemplate = t('business.seo.description');

    return {
        title: titleTemplate.replace('{businessName}', businessName),
        description: descTemplate.replace('{businessName}', businessName),
        alternates: generateAlternates(`/b/${slug}`),
    };
}

export default async function Page({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<JSX.Element> {
    const { slug } = await params;
    const data = await loadPublicBusinessPage(slug);

    if (!data) {
        // A real 404 for search engines and link previews; ./not-found.tsx renders the same state.
        notFound();
    }

    // Package 3: nobody can book this business yet. A calm «getting ready» state instead of empty
    // sections; the owner previews it and gets the way to the launch steps.
    if (!data.bookable) {
        return (
            <>
                <BusinessPageViewTracker bizId={data.biz.id} />
                <BusinessNotReady biz={data.biz} isManager={await viewerManagesBusiness(data.biz.id)} />
            </>
        );
    }

    // «Для кого» (docs/AUDIENCE_SPLIT.md): the page opens by a direct link whatever the side; services
    // are filtered for it and a salon for the other side shows a hint with a switch.
    const viewer = await resolveViewerAudience();

    return (
        <>
            <BusinessPageViewTracker bizId={data.biz.id} />
            <BusinessInfo data={data} viewerAudience={viewer.audience} signedIn={viewer.signedIn} />
        </>
    );
}
