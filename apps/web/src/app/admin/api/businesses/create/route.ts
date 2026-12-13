export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import {
    createManualBusiness,
    type ManualBusinessCreationInput,
} from '@/lib/manualBusinessCreationService';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

export async function POST(request: Request) {
    try {
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) {
            // Keep the { ok, code, error } shape ManualBusinessCreateForm reads; the status comes from the gate.
            const status = access.response.status;
            const gateBody = (await access.response.json().catch(() => ({}))) as { message?: string };
            const code = status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'role_check_failed';
            return NextResponse.json({ ok: false, code, error: gateBody.message }, { status });
        }
        const user = access.user;

        const input = (await request.json()) as ManualBusinessCreationInput;

        const result = await createManualBusiness({
            admin: createSupabaseAdminClient(),
            actorUserId: user.id,
            input,
        });

        if (!result.ok) {
            if (result.status >= 500) {
                logError('AdminBusinessCreate', 'Manual business creation failed', { reason: result.code, message: result.message });
            }
            return NextResponse.json(
                {
                    ok: false,
                    code: result.code,
                    error: result.message,
                    duplicates: result.duplicates,
                },
                { status: result.status },
            );
        }

        return NextResponse.json({ ok: true, id: result.businessId }, { status: 201 });
    } catch (error) {
        logError('AdminBusinessCreate', 'Failed to create business', error);
        return NextResponse.json(
            {
                ok: false,
                code: 'unexpected_error',
                error: publicErrorMessage(error, DATABASE_FAILURE_MESSAGES.internal),
            },
            { status: 500 },
        );
    }
}
