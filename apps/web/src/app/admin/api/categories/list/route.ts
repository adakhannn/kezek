// apps/web/src/app/admin/api/categories/list/route.ts
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {NextResponse} from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';

export async function GET() {

    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    const supa = access.supabase;

    // берём из RPC с usage_count
    const {data, error} = await supa.rpc('categories_with_usage_v2');
    if (error) return NextResponse.json({ok: false, error: reportDatabaseError('AdminCategoriesList', error, DATABASE_FAILURE_MESSAGES.load)}, {status: 400});
    return NextResponse.json({ok: true, items: data ?? []});
}
