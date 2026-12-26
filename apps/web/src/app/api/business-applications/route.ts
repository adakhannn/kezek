export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, DATABASE_FAILURE_MESSAGES, publicErrorMessage, withErrorHandler } from '@/lib/apiErrorHandler';
import { applicationSubmissionLimitResponse, readApplicationBody } from '@/lib/applicationSubmissionLimits';
import {
    readMyLatestBusinessApplication,
    submitBusinessApplication,
    type BusinessApplicationInput,
} from '@/lib/businessApplicationService';
import { notifyBusinessApplicationSubmitted } from '@/lib/businessRoleApplicationNotificationService';
import { logError } from '@/lib/log';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

/**
 * The signed-in user's latest business application and its status (web /business/apply and the
 * app's BusinessApplyScreen). Read with the service client, filtered by the caller's own user id.
 */
export async function GET() {
    return withErrorHandler('BusinessApplicationStatus', async () => {
        const supabase = await createSupabaseServerClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401);

        let admin: ReturnType<typeof createSupabaseAdminClient>;
        try {
            admin = createSupabaseAdminClient();
        } catch (error) {
            logError('BusinessApplicationStatus', 'Service client is not configured', error);
            return createErrorResponse('service_unavailable', serverBusinessRu['server.business.applicationsServiceNotConfigured'], undefined, 503);
        }

        try {
            const application = await readMyLatestBusinessApplication({ admin, userId: user.id });
            return NextResponse.json({ ok: true as const, application });
        } catch (error) {
            logError('BusinessApplicationStatus', 'Could not read the applicant status', error);
            return createErrorResponse('internal', DATABASE_FAILURE_MESSAGES.load, undefined, 500);
        }
    });
}

// Sign-in first, then the account and address limits (applicationSubmissionLimits.ts); every answer
// is translated by withLocalizedMessages (FE-10).
export const POST = withLocalizedMessages(async function POST(request: Request) {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
        return Response.json(
            { ok: false, message: 'Войдите в аккаунт Kelchi перед отправкой заявки.', code: 'auth_required' },
            { status: 401 },
        );
    }
    const limited = await applicationSubmissionLimitResponse(request, 'business', user.id);
    if (limited) return limited;
    const body = await readApplicationBody<BusinessApplicationInput>(request, () => Response.json(
        { ok: false, message: 'Неверный формат запроса', code: 'invalid_request' },
        { status: 400 },
    ));
    if (!body.ok) return body.response;
    const input = body.input;
    try {
        const admin = createSupabaseAdminClient();
        const result = await submitBusinessApplication({ admin, userId: user.id, input });
        if (!result.ok) return Response.json({ ok: false, message: result.message, code: result.code }, { status: result.status });
        try {
            const displayName = typeof input.contact_name === 'string' && input.contact_name.trim()
                ? input.contact_name.trim()
                : typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()
                    ? user.user_metadata.full_name.trim()
                    : user.email ?? user.phone ?? 'Пользователь Kelchi';
            await notifyBusinessApplicationSubmitted(admin, {
                id: result.id,
                businessName: typeof input.business_name === 'string' ? input.business_name.trim() : 'Kelchi',
                origin: new URL(request.url).origin,
                applicant: {
                    id: user.id,
                    name: displayName,
                    email: typeof input.email === 'string' ? input.email.trim() : user.email,
                },
            });
        } catch (notificationError) {
            logError('ApplicationNotification', 'Business application notification workflow failed', notificationError);
        }
        return Response.json({ ok: true, id: result.id });
    } catch (error) {
        logError('BusinessApplications', 'Business application submission failed', error);
        if (
            error instanceof Error
            && error.message.includes('SUPABASE_SERVICE_ROLE_KEY')
        ) {
            return Response.json({
                ok: false,
                message: 'Business application submission is temporarily unavailable',
                code: 'service_unavailable',
            }, { status: 503 });
        }
        return Response.json({
            ok: false,
            message: publicErrorMessage(error, 'Не удалось отправить заявку'),
            code: 'unexpected_error',
        }, { status: 500 });
    }
});
