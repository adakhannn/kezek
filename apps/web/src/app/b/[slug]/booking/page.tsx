import type { Metadata } from 'next';
import { JSX } from 'react';

import { BusinessNotReady } from '../BusinessNotReady';

import { BookingFormClient } from './BookingFormClient';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { generateAlternates, placeRobots } from '@/lib/seo';

export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<Metadata> {
    const { slug } = await params;
    const locale = await getServerLocale();
    const t = getT(locale);
    const fallbackName = t('booking.seo.businessFallback', 'Бизнес');
    
    // Получаем данные о бизнесе для метаданных
    const data = await loadPublicBusinessPage(slug);
    if (!data) {
        const titleTemplate = t('booking.seo.title');
        const descTemplate = t('booking.seo.description');
        return {
            title: titleTemplate.replace('{businessName}', fallbackName),
            description: descTemplate.replace('{businessName}', fallbackName),
            alternates: generateAlternates(`/b/${slug}/booking`),
        };
    }
    
    const businessName = data.biz.name || fallbackName;
    const titleTemplate = t('booking.seo.title');
    const descTemplate = t('booking.seo.description');
    
    return {
        title: titleTemplate.replace('{businessName}', businessName),
        description: descTemplate.replace('{businessName}', businessName),
        alternates: generateAlternates(`/b/${slug}/booking`),
        robots: placeRobots(data.biz),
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
        const t = await getT();
        return <div className="p-6">{t('business.notFound.title', 'Заведение не найдено')}</div>;
    }
    // Package 3: the shared booking link of a business nobody can book yet opens a calm state, not
    // an empty booking form.
    if (!data.bookable) {
        return <BusinessNotReady biz={data.biz} isManager={await viewerManagesBusiness(data.biz.id)} />;
    }
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the form lists services for the client's side.
    const viewer = await resolveViewerAudience();
    return <BookingFormClient data={{ ...data, viewerAudience: viewer.audience, viewerSignedIn: viewer.signedIn }} />;
}


