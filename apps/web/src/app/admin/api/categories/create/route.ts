// apps/web/src/app/admin/api/categories/create/route.ts
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {PostgrestError} from '@supabase/supabase-js';
import {NextResponse} from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import {logError} from '@/lib/log';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

type Body = { name_ru: string; slug?: string | null; is_active?: boolean };
type InsertedId = { id: string };

const norm = (s?: string | null) => {
    const v = (s ?? '').trim();
    return v.length ? v : null;
};

function slugify(input: string) {
    // RU + KG (ө, ү, ң) базовая транслитерация
    const map: Record<string, string> = {
        а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
        м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh',
        щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
        ө: 'o', ү: 'u', ң: 'ng',
    };
    return input
        .toLowerCase()
        .split('')
        .map((ch) => map[ch] ?? ch)
        .join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/--+/g, '-');
}

export const POST = withLocalizedMessages(async function POST(req: Request) {
    try {

 // без await
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const admin = createSupabaseAdminClient();
        const b = (await req.json()) as Body;

        const name_ru = norm(b.name_ru);
        if (!name_ru) return NextResponse.json({ok: false, error: 'Название обязательно'}, {status: 400});

        const slug = norm(b.slug) ?? slugify(name_ru);
        if (!/^[a-z0-9-]{2,}$/.test(slug)) {
            return NextResponse.json({ok: false, error: 'Некорректный slug'}, {status: 400});
        }

        const {data, error} = await admin
            .from('categories')
            .insert({name_ru, slug, is_active: b.is_active ?? true})
            .select('id')
            .maybeSingle<InsertedId>();

        if (error) {
            const pgErr = error as PostgrestError;
            const isDuplicate = pgErr.code === '23505' || /duplicate|unique/i.test(pgErr.message);
            return NextResponse.json(
                {ok: false, error: isDuplicate ? 'Такой slug уже существует' : reportDatabaseError('CategoryCreate', pgErr, DATABASE_FAILURE_MESSAGES.save)},
                {status: isDuplicate ? 409 : 400},
            );
        }

        return NextResponse.json({ok: true, id: data?.id});
    } catch (e) {
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        logError('CategoryCreate', 'Failed to create category', e);
        return NextResponse.json({ok: false, error: msg}, {status: 500});
    }
});
