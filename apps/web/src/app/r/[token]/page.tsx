import type { Metadata } from 'next';

import { ReviewRequestClient } from './ReviewRequestClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { logError } from '@/lib/log';
import { readReviewRequest, type ReviewRequestView } from '@/lib/reviewRequests/reviewRequestService';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The page of a review link (docs/REVIEW_REQUESTS.md): no sign-in, the token in the path is the proof.
 * Not indexed, and no referrer leaves it, so the token is not passed on to other sites.
 */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return {
        title: t('ratings.reviewRequest.metaTitle'),
        robots: { index: false, follow: false },
        referrer: 'no-referrer',
    };
}

export default async function ReviewRequestPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    let view: ReviewRequestView;
    try {
        view = await readReviewRequest(getServiceClient(), token);
    } catch (error) {
        // FE-08: a failed read is a load error, not «the link no longer works».
        logError('ReviewRequestPage', 'Failed to read a review link', { error });
        return <LoadFailedNotice page />;
    }
    return <ReviewRequestClient token={token} initial={view} />;
}
