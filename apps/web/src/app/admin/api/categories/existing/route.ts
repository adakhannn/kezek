// apps/web/src/app/admin/api/categories/suggest/route.ts
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {NextResponse} from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import {logError} from '@/lib/log';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

type BizCategoriesRow = { categories: string[] | null };

export async function GET() {
    try {
        // проверяем, что вызвал супер-админ
 // без await
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        // собираем уникальные категории из businesses.categories (text[])
        const admin = createSupabaseAdminClient();
        const {data, error} = await admin
            .from('businesses')
            .select('categories')
            .limit(10000)
            .returns<BizCategoriesRow[]>();

        if (error) return NextResponse.json({ok: false, error: reportDatabaseError('CategorySuggest', error, DATABASE_FAILURE_MESSAGES.load)}, {status: 400});

        const set = new Set<string>();
        for (const row of data ?? []) {
            for (const c of row.categories ?? []) {
                const v = c?.trim();
                if (v) set.add(v);
            }
        }

        return NextResponse.json({ok: true, data: Array.from(set).sort()});
    } catch (e) {
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        logError('CategorySuggest', 'Failed to suggest categories', e);
        return NextResponse.json({ok: false, error: msg}, {status: 500});
    }
}
