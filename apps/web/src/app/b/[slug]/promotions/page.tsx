import { businessLocalDate, isClientVisiblePromotion, isPromotionValidOnDay } from '@shared-client/promotions';
import type { Metadata } from 'next';
import { JSX } from 'react';

import PromotionsPageClient from './PromotionsPageClient';

import { getT } from '@/app/_components/i18n/server';
import { logError } from '@/lib/log';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { placeRobots } from '@/lib/seo';

async function getData(slug: string) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

    async function q(path: string, init?: RequestInit) {
        const r = await fetch(`${url}/rest/v1/${path}`, {
            ...init,
            headers: { apikey: anon, Authorization: `Bearer ${anon}`, ...(init?.headers || {}) },
            cache: 'no-store',
        });
        if (!r.ok) throw new Error(await r.text());
        return r.json();
    }

    const [biz] = await q(
        `businesses?select=id,slug,name,address,phones,review_avg,review_count,tz&slug=eq.${encodeURIComponent(slug)}&is_approved=eq.true&limit=1`
    );
    if (!biz) return null;

    const branches = await q(
        `branches?select=id,name,address,review_avg,review_count&biz_id=eq.${biz.id}&is_active=eq.true&order=review_avg.desc.nullslast&order=name.asc`
    );

    // активные акции для всех филиалов бизнеса с полной информацией
    const branchIds = branches.map((b: { id: string }) => b.id);
    let promotions: Array<{
        id: string;
        branch_id: string;
        promotion_type: string;
        title_ru: string | null;
        title_ky?: string | null;
        title_en?: string | null;
        description_ru?: string | null;
        description_ky?: string | null;
        description_en?: string | null;
        params: Record<string, unknown>;
        valid_from?: string | null;
        valid_to?: string | null;
        branches?: { name: string };
    }> = [];

    if (branchIds.length > 0) {
        const branchIdsStr = branchIds.join(',');
        promotions = await q(
            `branch_promotions?select=id,branch_id,promotion_type,title_ru,title_ky,title_en,description_ru,description_ky,description_en,params,valid_from,valid_to,branches(name)&branch_id=in.(${branchIdsStr})&is_active=eq.true&order=created_at.desc`
        );
    }

    // R1/R6/R12: only promotions a client can get today in the business time zone.
    const today = businessLocalDate(biz.tz);
    return { biz, branches, promotions: promotions.filter((promotion) => isClientVisiblePromotion(promotion) && isPromotionValidOnDay(promotion, today)) };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
    // A failed read is told by the page itself.
    const data = await loadPublicBusinessPage((await params).slug).catch(() => null);
    return { robots: data ? placeRobots(data.biz) : undefined };
}

export default async function PromotionsPage({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<JSX.Element> {
    const { slug } = await params;
    let data: Awaited<ReturnType<typeof getData>>;
    try {
        data = await getData(slug);
    } catch (error) {
        // R12: a failed read is a friendly message, not a crash page with the database text.
        logError('PublicPromotionsPage', 'Failed to load promotions', error);
        const t = await getT();
        return <div className="p-6">{t('business.promotions.loadFailed', 'Не удалось загрузить акции. Обновите страницу чуть позже.')}</div>;
    }
    if (!data) {
        const t = await getT();
        return <div className="p-6">{t('business.notFound.title', 'Заведение не найдено')}</div>;
    }
    return <PromotionsPageClient data={data} />;
}

