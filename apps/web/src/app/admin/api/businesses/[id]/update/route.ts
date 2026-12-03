export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

import { DATABASE_FAILURE_MESSAGES, publicErrorMessage, reportDatabaseError } from '@/lib/apiErrorHandler';
import { validatePublicContactPatch } from '@/lib/businessContacts';
import { logError } from '@/lib/log';
import { getRouteParamRequired } from '@/lib/routeParams';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { validateRequest } from '@/lib/validation/apiValidation';
import { businessUpdateSchema } from '@/lib/validation/businessUpdateSchemas';
import type { Database } from '@/types/supabase';

function validSlug(s: string): boolean {
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
}

export async function PATCH(req: Request, context: unknown) {
    try {
        const bizId = await getRouteParamRequired(context, 'id');

        const supa = await createSupabaseServerClient();

        const {
            data: { user },
        } = await supa.auth.getUser();
        if (!user) {
            return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 });
        }

        const { data: isSuper, error: superErr } = await supa.rpc('is_super_admin');

        if (superErr || !isSuper) {
            return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
        }

        const validation = await validateRequest(req, businessUpdateSchema);
        if (!validation.success) return validation.response;
        const body = validation.data;
        const admin = createSupabaseAdminClient();

        const { data: existing, error: fetchErr } = await admin
            .from('businesses')
            .select('id, slug')
            .eq('id', bizId)
            .maybeSingle();

        if (fetchErr || !existing) {
            return NextResponse.json({ ok: false, error: 'business not found' }, { status: 404 });
        }

        const updates: Database['public']['Tables']['businesses']['Update'] = {};

        if (body.name !== undefined) {
            const name = typeof body.name === 'string' ? body.name.trim() : '';
            if (!name) {
                return NextResponse.json({ ok: false, error: 'name cannot be empty' }, { status: 400 });
            }
            updates.name = name;
        }

        if (body.slug !== undefined) {
            const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
            if (!slug || !validSlug(slug)) {
                return NextResponse.json({ ok: false, error: 'invalid slug' }, { status: 400 });
            }
            if (slug !== existing.slug) {
                const { data: conflict } = await admin
                    .from('businesses')
                    .select('id')
                    .eq('slug', slug)
                    .neq('id', bizId)
                    .limit(1)
                    .maybeSingle();
                if (conflict) {
                    return NextResponse.json({ ok: false, error: 'slug is already taken' }, { status: 409 });
                }
            }
            updates.slug = slug;
        }

        if (body.categories !== undefined) {
            if (body.categories === null || (Array.isArray(body.categories) && body.categories.length === 0)) {
                updates.categories = [];
            } else if (Array.isArray(body.categories)) {
                const slugs = body.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim());
                const { data: catRows } = await admin.from('categories').select('slug,is_active').in('slug', slugs);
                const validSet = new Set((catRows || []).filter((c) => c.is_active !== false).map((c) => c.slug));
                const invalid = slugs.filter((s) => !validSet.has(s));
                if (invalid.length) {
                    return NextResponse.json({ ok: false, error: `invalid categories: ${invalid.join(', ')}` }, { status: 400 });
                }
                updates.categories = slugs;
            } else {
                return NextResponse.json({ ok: false, error: 'categories must be array or null' }, { status: 400 });
            }
        }

        if (body.address !== undefined) {
            updates.address = body.address === null || body.address === '' ? null : String(body.address).trim() || null;
        }

        if (body.phones !== undefined) {
            updates.phones = body.phones === null ? null : Array.isArray(body.phones) ? body.phones.filter((p): p is string => typeof p === 'string').map((p) => p.trim()).filter(Boolean) : [];
        }

        const contactFieldsPresent = ['contact_phone', 'contact_whatsapp', 'contact_email', 'website_url']
            .some((field) => field in body);
        if (contactFieldsPresent) {
            const contacts = validatePublicContactPatch(body);
            if (!contacts.ok) {
                return NextResponse.json({ ok: false, error: contacts.message }, { status: 400 });
            }
            Object.assign(updates, contacts.value);
        }

        if (body.is_approved !== undefined) {
            updates.is_approved = !!body.is_approved;
        }

        // «Для кого салон» (docs/AUDIENCE_SPLIT.md); the schema accepts only women, men or all.
        if (body.audience !== undefined) {
            updates.audience = body.audience;
        }

        if (Object.keys(updates).length === 0) {
            return NextResponse.json({ ok: true, data: existing });
        }

        const { data: updated, error: updateErr } = await admin
            .from('businesses')
            .update(updates)
            .eq('id', bizId)
            .select()
            .single();

        if (updateErr) {
            return NextResponse.json({ ok: false, error: reportDatabaseError('AdminBusinessUpdate', updateErr, DATABASE_FAILURE_MESSAGES.save) }, { status: 400 });
        }

        return NextResponse.json({ ok: true, data: updated });
    } catch (e) {
        logError('AdminBusinessUpdate', 'Failed to update business', e);
        const msg = publicErrorMessage(e, DATABASE_FAILURE_MESSAGES.internal);
        return NextResponse.json({ ok: false, error: msg }, { status: 500 });
    }
}
