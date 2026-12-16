import { DATABASE_FAILURE_MESSAGES, databaseFailure, reportDatabaseError } from '@/lib/apiErrorHandler';
import { mapApplicationPolicyError } from '@/lib/applicationPolicy';
import { normalizeBusinessNameForMatch } from '@/lib/businessName';
import { slugifyBusinessName } from '@/lib/businessSlug';
import { initBusinessSections } from '@/lib/sections/businessSections';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import type { DbQueryClient, DbTableClient } from '@/lib/supabaseTypes';

type AdminLike = DbTableClient;

type BusinessRegistrationApplicationRow = {
    id: string;
    applicant_user_id: string | null;
    phone: string | null;
    business_name: string | null;
    category: string | null;
    created_business_id?: string | null;
};

export type DirectoryLinks = {
    instagram?: string | null;
    two_gis?: string | null;
    google_maps?: string | null;
    yandex_maps?: string | null;
};

export type BusinessApplicationInput = {
    contact_name?: unknown;
    phone?: unknown;
    email?: unknown;
    business_name?: unknown;
    category?: unknown;
    comment?: unknown;
    website?: unknown;
    instagram?: unknown;
    two_gis?: unknown;
    google_maps?: unknown;
    yandex_maps?: unknown;
};

function text(value: unknown, max: number) {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function safeUrl(value: unknown): string | null {
    const raw = text(value, 500);
    if (!raw) return null;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
    } catch {
        return null;
    }
}

const INSTAGRAM_HANDLE = /^@?([A-Za-z0-9._]{1,30})$/;
const INSTAGRAM_HOST = /^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i;
const TWO_GIS_HOST = /^(?:https?:\/\/)?(?:www\.)?2gis\.[a-z]{2,}\//i;

/**
 * A directory field the applicant typed: a link (with or without https://) or plain text. A link
 * goes to directory_links (the first branch shows it to clients); text that is not a link is kept
 * for the reviewer in the comment instead of being dropped.
 */
type DirectoryValue = { url: string | null; note: string | null };

function directoryValue(raw: string, host: RegExp, handleBase?: string): DirectoryValue {
    if (!raw) return { url: null, note: null };
    const handle = handleBase ? raw.match(INSTAGRAM_HANDLE) : null;
    if (handle && handleBase) return { url: `${handleBase}${handle[1]}`, note: null };
    const url = safeUrl(raw) ?? (host.test(raw) ? safeUrl(`https://${raw.replace(/^https?:\/\//i, '')}`) : null);
    return url ? { url, note: null } : { url: null, note: raw };
}

/** `@salon_osh`, `salon_osh` or `instagram.com/salon_osh` → `https://instagram.com/salon_osh`. */
export function normalizeInstagram(value: unknown): DirectoryValue {
    return directoryValue(text(value, 500), INSTAGRAM_HOST, 'https://instagram.com/');
}

/** A 2GIS link, with or without the scheme; other text is a note for the reviewer. */
export function normalizeTwoGis(value: unknown): DirectoryValue {
    return directoryValue(text(value, 500), TWO_GIS_HOST);
}

function directoryLinks(input: BusinessApplicationInput): { links: DirectoryLinks; notes: string[] } {
    const instagram = normalizeInstagram(input.instagram);
    const twoGis = normalizeTwoGis(input.two_gis);
    const notes = [
        instagram.note ? `Instagram: ${instagram.note}` : null,
        twoGis.note ? `2GIS: ${twoGis.note}` : null,
    ].filter((note): note is string => Boolean(note));
    return {
        links: {
            instagram: instagram.url,
            two_gis: twoGis.url,
            google_maps: safeUrl(input.google_maps),
            yandex_maps: safeUrl(input.yandex_maps),
        },
        notes,
    };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The contact rule of the application form (web and app): the phone is required (the team calls
 * or writes to it, and the duplicate limits are keyed on it); e-mail is optional, checked when given.
 */
export function validateApplicationContacts(params: { phone: string | null; email: string }):
    | { ok: true }
    | { ok: false; code: 'required_fields' | 'invalid_email' } {
    if (!params.phone) return { ok: false, code: 'required_fields' };
    if (params.email && !EMAIL_PATTERN.test(params.email)) return { ok: false, code: 'invalid_email' };
    return { ok: true };
}

export type MyBusinessApplicationStatus = 'pending' | 'approved' | 'rejected';

export type MyBusinessApplication = {
    id: string;
    status: MyBusinessApplicationStatus;
    created_at: string;
    reviewed_at: string | null;
    business_name: string;
    category: string | null;
    /** The reviewer's reason, only for a rejected application. */
    rejection_reason: string | null;
    /** The created business, once approved. */
    business: { id: string; slug: string | null } | null;
};

type MyApplicationRow = {
    id: string;
    status: string | null;
    created_at: string;
    reviewed_at: string | null;
    business_name: string | null;
    category: string | null;
    review_note: string | null;
    created_business_id: string | null;
};

/**
 * The signed-in applicant's latest business application (service client, always filtered by
 * `userId`). `new` and `contacted` are both «pending» for the applicant.
 */
export async function readMyLatestBusinessApplication(params: {
    admin: AdminLike;
    userId: string;
}): Promise<MyBusinessApplication | null> {
    const { data, error } = await params.admin
        .from('business_registration_applications')
        .select('id,status,created_at,reviewed_at,business_name,category,review_note,created_business_id')
        .eq('applicant_user_id', params.userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
    if (error) throw databaseFailure(error, DATABASE_FAILURE_MESSAGES.load);
    if (!data) return null;

    const row = data as MyApplicationRow;
    const status: MyBusinessApplicationStatus = row.status === 'approved'
        ? 'approved'
        : row.status === 'rejected' ? 'rejected' : 'pending';

    let business: MyBusinessApplication['business'] = null;
    if (status === 'approved' && row.created_business_id) {
        const { data: created, error: businessError } = await params.admin
            .from('businesses')
            .select('id,slug')
            .eq('id', row.created_business_id)
            .maybeSingle();
        if (businessError) throw databaseFailure(businessError, DATABASE_FAILURE_MESSAGES.load);
        const found = created as { id: string; slug: string | null } | null;
        business = { id: row.created_business_id, slug: found?.slug ?? null };
    }

    return {
        id: row.id,
        status,
        created_at: row.created_at,
        reviewed_at: row.reviewed_at,
        business_name: row.business_name ?? '',
        category: row.category,
        rejection_reason: status === 'rejected' ? row.review_note?.trim() || null : null,
        business,
    };
}

export async function approveBusinessApplicationAndCreateBusiness(params: {
    admin: DbQueryClient;
    applicationId: string;
    reviewerUserId: string;
}) {
    const { data: application, error: applicationError } = await params.admin
        .from('business_registration_applications')
        .select('id,applicant_user_id,phone,business_name,category,created_business_id')
        .eq('id', params.applicationId)
        .maybeSingle();

    if (applicationError) {
        return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', applicationError, 'Не удалось сохранить заявку') };
    }
    if (!application) {
        return { ok: false as const, status: 404, message: 'Заявка не найдена' };
    }

    const row = application as BusinessRegistrationApplicationRow;
    if (row.created_business_id) {
        const { error: updateExistingError } = await params.admin
            .from('business_registration_applications')
            .update({
                status: 'approved',
                reviewed_at: new Date().toISOString(),
                reviewed_by: params.reviewerUserId,
                updated_at: new Date().toISOString(),
            })
            .eq('id', row.id);

        if (updateExistingError) {
            return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', updateExistingError, 'Не удалось сохранить заявку') };
        }
        return { ok: true as const, businessId: row.created_business_id, alreadyCreated: true };
    }

    const businessName = (row.business_name ?? '').trim();
    if (!businessName) {
        return { ok: false as const, status: 400, message: 'В заявке нет названия бизнеса' };
    }

    const slug = await makeUniqueBusinessSlug(params.admin, businessName);
    const category = await resolveBusinessCategory(params.admin, row.category);
    let ownerRoleId: string | null = null;

    if (row.applicant_user_id) {
        const { data: ownerRole, error: ownerRoleError } = await params.admin
            .from('roles')
            .select('id')
            .eq('key', 'owner')
            .maybeSingle();

        if (ownerRoleError) {
            return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', ownerRoleError, 'Не удалось сохранить заявку') };
        }
        if (!ownerRole?.id) {
            return { ok: false as const, status: 400, message: 'Основная роль владельца не найдена.' };
        }
        ownerRoleId = ownerRole.id;
    }

    const { data: createdBusiness, error: createError } = await params.admin
        .from('businesses')
        .insert({
            name: businessName,
            slug,
            owner_id: row.applicant_user_id,
            categories: [category],
            // Applicant phone is review/contact data, not a public business contact.
            // The owner configures business-owned contacts after approval.
            phones: null,
            contact_phone: null,
            contact_whatsapp: null,
            contact_email: null,
            website_url: null,
            branch_limit: 1,
            is_approved: true,
            creation_source: 'public_application',
            created_by_user_id: params.reviewerUserId,
            source_application_id: row.id,
        })
        .select('id')
        .single();

    if (createError || !createdBusiness?.id) {
        return {
            ok: false as const,
            status: 400,
            message: createError
                ? reportDatabaseError('BusinessApplicationApproval', createError, 'Не удалось создать бизнес из заявки')
                : 'Не удалось создать бизнес из заявки',
        };
    }

    const sectionsError = await initBusinessSections(params.admin, createdBusiness.id);
    if (sectionsError) {
        await params.admin.from('businesses').delete().eq('id', createdBusiness.id);
        return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', sectionsError, 'Не удалось создать бизнес из заявки') };
    }

    if (row.applicant_user_id && ownerRoleId) {
        const { error: ownerRoleError } = await params.admin
            .from('user_roles')
            .insert({
                user_id: row.applicant_user_id,
                role_id: ownerRoleId,
                biz_id: createdBusiness.id,
            });

        if (ownerRoleError && ownerRoleError.code !== '23505') {
            await params.admin.from('businesses').delete().eq('id', createdBusiness.id);
            return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', ownerRoleError, 'Не удалось сохранить заявку') };
        }
    }

    const { error: updateApplicationError } = await params.admin
        .from('business_registration_applications')
        .update({
            status: 'approved',
            reviewed_at: new Date().toISOString(),
            reviewed_by: params.reviewerUserId,
            updated_at: new Date().toISOString(),
            created_business_id: createdBusiness.id,
        })
        .eq('id', row.id);

    if (updateApplicationError) {
        await params.admin.from('user_roles').delete().eq('biz_id', createdBusiness.id);
        await params.admin.from('businesses').delete().eq('id', createdBusiness.id);
        return { ok: false as const, status: 400, message: reportDatabaseError('BusinessApplicationApproval', updateApplicationError, 'Не удалось сохранить заявку') };
    }

    return { ok: true as const, businessId: createdBusiness.id, alreadyCreated: false };
}

export { slugifyBusinessName } from '@/lib/businessSlug';

async function makeUniqueBusinessSlug(admin: AdminLike, baseName: string): Promise<string> {
    const base = slugifyBusinessName(baseName);

    for (let index = 0; index < 50; index += 1) {
        const candidate = index === 0 ? base : `${base}-${index + 1}`;
        const { data, error } = await admin
            .from('businesses')
            .select('id')
            .eq('slug', candidate)
            .limit(1)
            .maybeSingle();

        if (error) throw databaseFailure(error, 'Не удалось проверить slug бизнеса');
        if (!data) return candidate;
    }

    return `${base}-${Date.now().toString(36)}`;
}

export async function resolveBusinessCategory(admin: AdminLike, rawCategory: string | null | undefined): Promise<string> {
    const normalized = (rawCategory ?? '').trim().toLowerCase();
    const { data, error } = await admin
        .from('categories')
        .select('slug,name_ru,is_active')
        .eq('is_active', true)
        .order('name_ru', { ascending: true });

    if (error) throw databaseFailure(error, 'Не удалось загрузить категории');

    const categories = (data ?? []) as Array<{ slug: string; name_ru: string | null; is_active: boolean | null }>;
    if (!categories.length) throw new Error('Нет активных категорий для создания бизнеса');

    const exact = categories.find((category) => (
        category.slug.toLowerCase() === normalized
        || (category.name_ru ?? '').trim().toLowerCase() === normalized
    ));
    if (exact) return exact.slug;

    if (normalized) {
        throw new Error(`Сначала добавьте предложенную категорию «${rawCategory?.trim()}» в справочник категорий.`);
    }

    return (categories.find((category) => category.slug === 'barbershop') ?? categories[0]).slug;
}

export async function submitBusinessApplication(params: {
    admin: AdminLike;
    userId?: string | null;
    input: BusinessApplicationInput;
}) {
    if (text(params.input.website, 200)) {
        return { ok: true as const, id: null }; // honeypot: do not reveal detection
    }

    const contactName = text(params.input.contact_name, 120);
    const businessName = text(params.input.business_name, 180);
    const phone = normalizePhoneToE164(text(params.input.phone, 40));
    const email = text(params.input.email, 254).toLowerCase();
    const contacts = validateApplicationContacts({ phone, email });
    if (!contactName || !businessName || !phone || (!contacts.ok && contacts.code === 'required_fields')) {
        return { ok: false as const, status: 400, code: 'required_fields', message: 'Укажите имя, название бизнеса и телефон.' };
    }
    if (!contacts.ok) {
        return { ok: false as const, status: 400, code: 'invalid_email', message: 'Укажите корректный email.' };
    }

    const normalizedBusinessName = normalizeBusinessNameForMatch(businessName);
    const slugPrefix = slugifyBusinessName(businessName);
    const { data: businessCandidates, error: businessLookupError } = await params.admin
        .from('businesses')
        .select('id,name,slug')
        .like('slug', `${slugPrefix}%`)
        .limit(25);
    if (businessLookupError) {
        throw databaseFailure(businessLookupError, 'Не удалось проверить название бизнеса');
    }
    const existingBusiness = (businessCandidates ?? []).find((candidate: { name?: string | null }) => (
        normalizeBusinessNameForMatch(candidate.name ?? '') === normalizedBusinessName
    ));
    if (existingBusiness) {
        return {
            ok: false as const,
            status: 409,
            code: 'business_exists',
            message: 'Бизнес с таким названием уже есть в Kezek. Запросите доступ владельца вместо создания повторной карточки.',
        };
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: duplicate, error: duplicateError } = await params.admin
        .from('business_registration_applications')
        .select('id')
        .eq('phone', phone)
        .gte('created_at', since)
        .in('status', ['new', 'contacted'])
        .limit(1)
        .maybeSingle();
    if (duplicateError) throw databaseFailure(duplicateError, 'Не удалось проверить заявку');
    if (duplicate) {
        return { ok: false as const, status: 409, code: 'recent_duplicate', message: 'Заявка с этим номером уже отправлена. Мы скоро свяжемся с вами.' };
    }

    const { links, notes } = directoryLinks(params.input);
    const comment = [text(params.input.comment, 2000), ...notes].filter(Boolean).join('\n\n').slice(0, 3000);
    const { data, error } = await params.admin
        .from('business_registration_applications')
        .insert({
            applicant_user_id: params.userId ?? null,
            contact_name: contactName,
            phone,
            email: email || null,
            business_name: businessName,
            category: text(params.input.category, 120) || null,
            comment: comment || null,
            directory_links: links,
            source: 'web',
        })
        .select('id')
        .single();
    if (error) {
        const policyFailure = mapApplicationPolicyError(error);
        if (policyFailure) return policyFailure;
        if (error.code === '23505') {
            return {
                ok: false as const,
                status: 409,
                code: 'pending_duplicate',
                message: 'Такая заявка уже ожидает рассмотрения.',
            };
        }
        throw databaseFailure(error, 'Не удалось сохранить заявку');
    }
    return { ok: true as const, id: data?.id ?? null };
}
