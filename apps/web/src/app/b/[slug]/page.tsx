import { openedByLink } from '@shared-client/shareLinks';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JSX } from 'react';

import BusinessInfo from './BusinessInfo';
import { BusinessNotReady } from './BusinessNotReady';
import { parseSalonParams } from './salon/salonModel';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { BusinessPageViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadBranchWeekHours } from '@/lib/publicBranchHours';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import { generateAlternates, getBaseUrl, placeRobots } from '@/lib/seo';
import { salonPreviewImage, socialPreview } from '@/lib/socialPreview';
import { getServiceClient } from '@/lib/supabaseService';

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
    const title = titleTemplate.replace('{businessName}', businessName);
    const description = descTemplate.replace('{businessName}', businessName);

    return {
        title,
        description,
        alternates: generateAlternates(`/b/${slug}`),
        robots: placeRobots(data.biz),
        openGraph: socialPreview({ title, description, url: `${getBaseUrl()}/b/${slug}`, image: salonPreviewImage(data.biz) }),
    };
}

export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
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
    // The opening line (direction C §5.2) and the link's branch, specialty, day, master and services.
    const branchIds = data.branches.map((branch) => branch.id);
    const today = formatInTimeZone(new Date(), resolveBusinessTimeZone(data.biz.tz), 'yyyy-MM-dd');
    const [viewer, branchHours, closures, query] = await Promise.all([
        resolveViewerAudience(),
        loadBranchWeekHours(data.biz.id, branchIds),
        readClosuresAhead(getServiceClient(), branchIds, today),
        searchParams ?? Promise.resolve({}),
    ]);

    const link = parseSalonParams(query);

    return (
        <>
            <BusinessPageViewTracker bizId={data.biz.id} />
            <BusinessInfo
                data={data}
                viewerAudience={viewer.audience}
                signedIn={viewer.signedIn}
                // The links on posters and in profiles are short and do not say where the master works.
                params={{ ...link, ...openedByLink(link, data) }}
                branchHours={branchHours}
                closures={closures}
            />
        </>
    );
}
