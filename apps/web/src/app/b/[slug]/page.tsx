import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JSX } from 'react';

import { PlaceAtOnce, type PresentPlace } from './PlaceAtOnce';
import { parseSalonParams } from './salon/salonModel';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { BusinessPageViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { openPlacePage, type PlacePage } from '@/lib/placePage';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { generateAlternates, getBaseUrl, placeRobots } from '@/lib/seo';
import { salonPreviewImage, socialPreview } from '@/lib/socialPreview';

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

/** Package 3: of a place nobody can book yet the page says only that, and its owner gets the way to the launch steps. */
async function withManager(page: PlacePage): Promise<PresentPlace> {
    return page.data.bookable ? page : { ...page, isManager: await viewerManagesBusiness(page.data.biz.id) };
}

export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
}): Promise<JSX.Element> {
    const { slug } = await params;
    // The link's branch, specialty, day, master and services (direction C §4.2).
    const link = parseSalonParams((await searchParams) ?? {});
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the page opens by a direct link whatever the side; services
    // are filtered for it and a salon for the other side shows a hint with a switch.
    const [opened, viewer] = await Promise.all([openPlacePage(slug, link), resolveViewerAudience()]);

    if (!opened) {
        // A real 404 for search engines and link previews; ./not-found.tsx renders the same state.
        notFound();
    }

    const known = opened.last ?? opened.present.data;

    return (
        <>
            <BusinessPageViewTracker bizId={known.biz.id} />
            <PlaceAtOnce
                present={opened.last ? opened.present.then((page) => page && withManager(page)) : await withManager(opened.present)}
                last={opened.last}
                viewerAudience={viewer.audience}
                signedIn={viewer.signedIn}
                params={link}
            />
        </>
    );
}
