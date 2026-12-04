import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse, DATABASE_FAILURE_MESSAGES, publicErrorMessage, staffAccessErrorResponse } from '@/lib/apiErrorHandler';
import { determineErrorType, getIpAddress, logApiMetric } from '@/lib/apiMetrics';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { checkVerifiedPrincipalRateLimit, rateLimitDeniedResponse, RateLimitConfigs } from '@/lib/rateLimit';
import { runStaffShiftClose } from '@/lib/staffShiftCloseService';
import { getServiceClient } from '@/lib/supabaseService';
import { validateRequest } from '@/lib/validation/apiValidation';
import { closeShiftSchema } from '@/lib/validation/schemas';
import { closeQueueAfterShift } from '@/lib/walkInQueue/walkInQueueService';

export async function runStaffShiftCloseHttp(req: Request): Promise<NextResponse> {
    const startTime = Date.now();
    const endpoint = '/api/staff/shift/close';
    let statusCode = 500;
    let staffId: string | undefined;
    let bizId: string | undefined;
    let userId: string | undefined;
    let errorMessage: string | undefined;

    try {
        const context = await getStaffContextForRequest(req, 'StaffShiftClose');
        const {
            supabase,
            userId: ctxUserId,
            staffId: ctxStaffId,
            bizId: ctxBizId,
        } = context;
        userId = ctxUserId;
        staffId = ctxStaffId;
        bizId = ctxBizId;

        const limit = await checkVerifiedPrincipalRateLimit(req, endpoint, { userId: ctxUserId, bizId: ctxBizId }, RateLimitConfigs.critical);
        if (!limit.success) return rateLimitDeniedResponse(limit);

        const validationResult = await validateRequest(req, closeShiftSchema);
        if (!validationResult.success) {
            const validationError = await validationResult.response.json();
            const message = validationError.errors
                ? `Ошибка валидации: ${validationError.errors
                      .map((error: { path: string; message: string }) => `${error.path}: ${error.message}`)
                      .join(', ')}`
                : validationError.message || 'Ошибка валидации данных';
            statusCode = 400;
            return createErrorResponse('validation', message, undefined, 400);
        }

        const result = await runStaffShiftClose({
            supabase,
            staffId,
            bizId,
            actorId: userId,
            expectedShiftId: validationResult.data.expectedShiftId,
            expectedRevision: validationResult.data.expectedRevision,
            items: validationResult.data.items ?? [],
        });

        if (!result.ok) {
            statusCode = result.statusCode;
            return createErrorResponse(result.errorType, result.message, undefined, result.statusCode);
        }
        // The walk-in queue of the closed day ends with the shift (docs/WALK_IN_QUEUE.md 4.8).
        await closeQueueAfterShift(getServiceClient(), { staffId, actorId: userId, as: 'staff' }, 'StaffShiftClose');

        statusCode = 200;
        logApiMetric({
            endpoint,
            method: 'POST',
            statusCode,
            durationMs: Date.now() - startTime,
            userId,
            staffId,
            bizId,
            ipAddress: getIpAddress(req),
            userAgent: req.headers.get('user-agent') || undefined,
        }).catch(() => {});

        return createSuccessResponse({ shift: result.shift });
    } catch (error) {
        // Staff card refusals (ARCH-02) are ordinary 400/403 answers, not server errors.
        const access = staffAccessErrorResponse(error);
        if (!access) logError('StaffShiftClose', 'Unexpected error', error);
        errorMessage = error instanceof Error ? error.message : 'Unknown error';
        const isAuthError =
            !access &&
            error instanceof Error &&
            (error.message === 'UNAUTHORIZED' ||
                error.message.toLowerCase().includes('auth') ||
                error.message.toLowerCase().includes('unauthorized'));
        statusCode = access ? access.status : isAuthError ? 401 : 500;

        logApiMetric({
            endpoint,
            method: 'POST',
            statusCode,
            durationMs: Date.now() - startTime,
            userId,
            staffId,
            bizId,
            errorMessage,
            errorType: determineErrorType(statusCode, errorMessage) || undefined,
            ipAddress: getIpAddress(req),
            userAgent: req.headers.get('user-agent') || undefined,
        }).catch(() => {});

        return access ?? createErrorResponse(isAuthError ? 'auth' : 'internal', publicErrorMessage(error, isAuthError ? 'Не авторизован' : DATABASE_FAILURE_MESSAGES.internal), undefined, statusCode);
    }
}
