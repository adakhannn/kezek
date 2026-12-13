// apps/web/src/app/admin/api/roles/list/route.ts
import {NextResponse} from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
    try {

        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;
        const supa = access.supabase;

        const {data: items, error} = await supa
            .from('roles')
            .select('*')
            .order('is_system', {ascending: false})
            .order('key', {ascending: true});

        if (error) return NextResponse.json({ok: false, error: reportDatabaseError('AdminRoles', error, DATABASE_FAILURE_MESSAGES.load)}, {status: 400});

        return NextResponse.json({ok: true, items});
    } catch (e: unknown) {
        logError('AdminRoles', 'Failed to list roles', e);
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        return NextResponse.json({ok: false, error: msg}, {status: 500});
    }
}

// поддержим POST для удобства (если ты дергал list POST'ом)
export const POST = GET;
