export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import {logError} from '@/lib/log';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { blockingFromError, readBlockingBookings } from '@/lib/scheduling/conflictBookings';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

type ScheduleItem = {
    day_of_week: number;
    intervals: Array<{ start: string; end: string }>;
    breaks: Array<{ start: string; end: string }>;
};

type Body = {
    schedule: ScheduleItem[];
};

function extractIds(urlStr: string): { id: string; branchId: string } {
    const parts = urlStr.split('/');
    const iBranches = parts.indexOf('branches');
    return { id: parts[parts.indexOf('businesses') + 1] ?? '', branchId: iBranches >= 0 ? parts[iBranches + 1] ?? '' : '' };
}

export const POST = withLocalizedMessages(async function POST(req: Request) {
    try {
        const { id, branchId } = extractIds(req.url);

        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;
        const user = access.user;

        const admin = createSupabaseAdminClient();
        const body = (await req.json()) as Body;

        // Проверяем, что филиал принадлежит бизнесу
        const { data: branch, error: branchError } = await admin
            .from('branches')
            .select('id, biz_id')
            .eq('id', branchId)
            .eq('biz_id', id)
            .maybeSingle();

        if (branchError) {
            return NextResponse.json({ ok: false, error: reportDatabaseError('BranchSchedule', branchError, DATABASE_FAILURE_MESSAGES.save) }, { status: 400 });
        }
        if (!branch) {
            return NextResponse.json({ ok: false, error: 'Филиал не найден' }, { status: 404 });
        }

        // Валидация расписания
        if (!Array.isArray(body.schedule)) {
            return NextResponse.json({ ok: false, error: 'schedule должен быть массивом' }, { status: 400 });
        }

        if (explicitSchedulingEnabled()) {
            const { error } = await admin.rpc('replace_branch_schedule', {
                p_biz: id, p_branch: branchId, p_actor: user.id, p_days: body.schedule,
            });
            if (error?.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
                const blocking = await readBlockingBookings({ actorId: user.id, bizId: id, blocking: blockingFromError(error) });
                return NextResponse.json({ ok: false, error: 'Новые часы конфликтуют с записями клиентов. Изменение не применено.', ...blocking }, { status: 409 });
            }
            if (error) return NextResponse.json({ ok: false, error: 'Проверьте все семь дней, интервалы и перерывы.' }, { status: 400 });
            return NextResponse.json({ ok: true });
        }

        // Удаляем старое расписание
        await admin.from('branch_working_hours').delete().eq('biz_id', id).eq('branch_id', branchId);

        // Вставляем новое расписание
        const inserts = body.schedule
            .filter((s) => s.intervals.length > 0) // Только рабочие дни
            .map((s) => ({
                biz_id: id,
                branch_id: branchId,
                day_of_week: s.day_of_week,
                intervals: s.intervals,
                breaks: s.breaks || [],
            }));

        if (inserts.length > 0) {
            const { error: insertError } = await admin.from('branch_working_hours').insert(inserts);
            if (insertError) {
                return NextResponse.json({ ok: false, error: reportDatabaseError('BranchSchedule', insertError, DATABASE_FAILURE_MESSAGES.save) }, { status: 400 });
            }
        }

        return NextResponse.json({ ok: true });
    } catch (e) {
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        logError('BranchSchedule', 'Failed to save branch schedule', e);
        return NextResponse.json({ ok: false, error: msg }, { status: 500 });
    }
});

export const GET = withLocalizedMessages(async function GET(req: Request) {
    try {
        const { id, branchId } = extractIds(req.url);

        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const admin = createSupabaseAdminClient();

        // Проверяем, что филиал принадлежит бизнесу
        const { data: branch, error: branchError } = await admin
            .from('branches')
            .select('id, biz_id')
            .eq('id', branchId)
            .eq('biz_id', id)
            .maybeSingle();

        if (branchError) {
            return NextResponse.json({ ok: false, error: reportDatabaseError('BranchSchedule', branchError, DATABASE_FAILURE_MESSAGES.load) }, { status: 400 });
        }
        if (!branch) {
            return NextResponse.json({ ok: false, error: 'Филиал не найден' }, { status: 404 });
        }

        // Загружаем расписание
        const { data: schedule, error: scheduleError } = await admin
            .from('branch_working_hours')
            .select('day_of_week, intervals, breaks')
            .eq('biz_id', id)
            .eq('branch_id', branchId)
            .order('day_of_week');

        if (scheduleError) {
            return NextResponse.json({ ok: false, error: reportDatabaseError('BranchSchedule', scheduleError, DATABASE_FAILURE_MESSAGES.load) }, { status: 400 });
        }

        return NextResponse.json({ ok: true, schedule: schedule || [] });
    } catch (e) {
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        logError('BranchSchedule', 'Failed to load branch schedule', e);
        return NextResponse.json({ ok: false, error: msg }, { status: 500 });
    }
});

