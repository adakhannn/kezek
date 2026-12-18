// apps/web/src/app/admin/api/roles/create/route.ts
import { NextResponse } from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Body = { key: string; name: string; description?: string | null };

export const POST = withLocalizedMessages(async function POST(req: Request) {
    try {

        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;
        const supa = access.supabase;

        const body = (await req.json()) as Body;
        const key  = (body.key ?? '').trim();
        const name = (body.name ?? '').trim();
        const description = (body.description ?? null) || null;

        // 'manager' was retired on 18 December 2026; the database refuses it too (roles_key_not_manager).
        if (!/^[a-z0-9_-]{2,32}$/.test(key) || key === 'manager') {
            return NextResponse.json({ ok:false, error:'Некорректный ключ роли' }, { status: 400 });
        }
        if (!name) {
            return NextResponse.json({ ok:false, error:'Название обязательно' }, { status: 400 });
        }

        // защитимся от «случайного» создания супер-админа как пользовательской роли
        const is_system = key === 'super_admin';

        const { data: row, error } = await supa
            .from('roles')
            .insert({ key, name, description, is_system })
            .select('id')
            .maybeSingle();

        if (error) return NextResponse.json({ ok:false, error: reportDatabaseError('AdminRoles', error, DATABASE_FAILURE_MESSAGES.save) }, { status: 400 });

        return NextResponse.json({ ok:true, id: row?.id });
    } catch (e: unknown) {
        logError('AdminRoles', 'Failed to create role', e);
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        return NextResponse.json({ ok:false, error: msg }, { status: 500 });
    }
});
