import type { Metadata } from 'next';
import { JSX } from 'react';

import { BusinessNotReady } from '../BusinessNotReady';

import { BookingFormClient } from './BookingFormClient';

import { getT, getServerLocale } from '@/app/_components/i18n/server';
import { getSupabaseUrl, getSupabaseAnonKey } from '@/lib/env';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { isBusinessBookable } from '@/lib/publicCatalog';
import { generateAlternates } from '@/lib/seo';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

async function getData(slug: string) {
    const url = getSupabaseUrl();
    const anon = getSupabaseAnonKey();

    async function q(path: string, init?: RequestInit) {
        const r = await fetch(`${url}/rest/v1/${path}`, {
            ...init,
            headers: { apikey: anon, Authorization: `Bearer ${anon}`, ...(init?.headers || {}) },
            cache: 'no-store',
        });
        if (!r.ok) throw new Error(await r.text());
        return r.json();
    }

    // Оптимизация: сначала получаем бизнес, затем параллельно загружаем все остальные данные
    const [biz] = await q(
        `businesses?select=id,slug,name,address,phones,contact_phone,contact_whatsapp,contact_email,website_url,rating_score,tz,description,logo_url&slug=eq.${encodeURIComponent(slug)}&is_approved=eq.true&limit=1`
    );
    if (!biz) return null;

    // Параллельная загрузка всех данных для улучшения производительности
    const [branches, services, staff] = await Promise.all([
        q(
            `branches?select=id,name,address,rating_score,contact_phone,contact_whatsapp,contact_email,website_url,inherit_business_contacts&biz_id=eq.${biz.id}&is_active=eq.true&order=rating_score.desc.nullslast&order=name.asc`
        ),
        q(
            `services?select=id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id&biz_id=eq.${biz.id}&active=eq.true&order=name_ru.asc`
        ),
        q(
            `staff?select=id,full_name,branch_id,avatar_url,rating_score&biz_id=eq.${biz.id}&is_active=eq.true&order=rating_score.desc.nullslast&order=full_name.asc`
        ),
    ]);

    // Активные акции для всех филиалов бизнеса (загружаем после получения branches)
    const branchIds = branches.map((b: { id: string }) => b.id);
    let promotions: Array<{
        id: string;
        branch_id: string;
        promotion_type: string;
        title_ru: string | null;
        params: Record<string, unknown>;
        branches?: { name: string };
    }> = [];

    if (branchIds.length > 0) {
        const branchIdsStr = branchIds.join(',');
        promotions = await q(
            `branch_promotions?select=id,branch_id,promotion_type,title_ru,params,branches(name)&branch_id=in.(${branchIdsStr})&is_active=eq.true&order=created_at.desc`
        );
    }

    return { biz, branches, services, staff, promotions };
}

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
    const data = await getData(slug);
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
    };
}

export default async function Page({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<JSX.Element> {
    const { slug } = await params;
    const data = await getData(slug);
    if (!data) {
        const t = await getT();
        return <main className="p-6">{t('business.notFound.title', 'Бизнес не найден')}</main>;
    }
    // Package 3: the shared booking link of a business nobody can book yet opens a calm state, not
    // an empty booking form.
    if (!(await isBusinessBookable(createSupabaseAnonClient(), data.biz.id))) {
        return <BusinessNotReady biz={data.biz} isManager={await viewerManagesBusiness(data.biz.id)} />;
    }
    return <BookingFormClient data={data} />;
}


