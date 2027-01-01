import type { Metadata } from 'next';

import MapPageClient from './MapPageClient';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { generateAlternates } from '@/lib/seo';


export async function generateMetadata(): Promise<Metadata> {
    const locale = await getServerLocale();
    const t = getT(locale);
    return {
        title: t('common.map.title', 'Заведения на карте'),
        alternates: generateAlternates('/map'),
    };
}

export default async function MapPage() {
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the map and «Рядом» filter by the client's side.
    const viewer = await resolveViewerAudience();
    return (
        <div className="min-h-[70vh]">
            <MapPageClient
                initialAudience={viewer.audience}
                signedIn={viewer.signedIn}
            />
        </div>
    );
}
