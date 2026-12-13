// apps/web/src/app/admin/api/businesses/[id]/delete/route.ts
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {NextResponse} from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import {} from '@/lib/apiErrorHandler';
import { runBusinessDelete } from '@/lib/businessDeleteService';
import { logError } from '@/lib/log';
import { getRouteParamRequired } from '@/lib/routeParams';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

/** Super-admin delete of a business without history (DB-14); a business with history is unapproved instead. */
export const POST = withLocalizedMessages(async function POST(_req: Request, context: unknown) {
    try {
        const bizId = await getRouteParamRequired(context, 'id');

        // проверяем, что вызывает супер-админ
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const result = await runBusinessDelete({ admin: createSupabaseAdminClient(), bizId });
        if (!result.ok) {
            return NextResponse.json({ ok: false, code: result.error, error: result.message }, { status: result.status });
        }

        return NextResponse.json({ok: true});
    } catch (e) {
        logError('BusinessDelete', 'Failed to delete business', e);
        return NextResponse.json({ ok: false, error: 'Не удалось удалить бизнес' }, { status: 500 });
    }
});
