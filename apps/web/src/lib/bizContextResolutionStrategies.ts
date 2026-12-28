import type { SupabaseClient } from '@supabase/supabase-js';

import { MANAGER_ROLE_KEYS } from './authContext';
import { BizAccessError } from './authDiagnostics';
import { managesBusiness } from './businessManagerAccess';
import { logDebug, logError, logWarn } from './log';

/** Диагностика процесса выбора бизнеса для логов и NO_BIZ_ACCESS. */
export interface BizContextDiagnostics {
    checkedSuperAdmin: boolean;
    checkedUserRoles: boolean;
    checkedOwnerId: boolean;
    userRolesCount?: number;
    eligibleRolesCount?: number;
    ownedBusinessesCount?: number;
    currentBizId?: string | null;
    hasCurrentBizRecord?: boolean;
    currentBizHasAllowedRole?: boolean;
    errors?: Array<{ step: string; error: string }>;
}

export type ManagerBusinessContext = {
    id: string;
    name: string | null;
    /**
     * Reserved for presentation until city_id is resolved through a canonical
     * city directory. The businesses table intentionally has no text city
     * column, so callers must not make a PostgREST selection for `city`.
     */
    city: string | null;
    slug: string | null;
    rating_score: number | null;
    tz: string | null;
    owner_id: string | null;
    branch_limit: number | null;
    contact_phone: string | null;
    contact_whatsapp: string | null;
    contact_email: string | null;
    website_url: string | null;
    /** false: the place opens only by its link (docs/EXAMPLE_PLACE.md). */
    in_catalog: boolean;
};

type BusinessRow = Omit<ManagerBusinessContext, 'city'>;

/**
 * Business identity is part of the authorized context: read with the same narrowly scoped client, so pages do not
 * repeat RLS-sensitive identity lookups or receive a service client.
 */
export const BUSINESS_COLUMNS = 'id,name,slug,rating_score,tz,owner_id,branch_limit,contact_phone,contact_whatsapp,contact_email,website_url,in_catalog';

type Read<T> = { data: T | null; error: { message: string } | null };
type RoleRow = { biz_id: string; role: { key: string } | null; business: BusinessRow | null };

/** What the choice is made from: the choice saved by the business switcher and the roles. Each row brings its business along. */
export type ManagerBusinessRows = {
    current: Read<{ biz_id: string | null; business: BusinessRow | null }>;
    roles: Read<RoleRow[]>;
};

/**
 * Every cabinet page and every request of the cabinet waits for this, so it is one round trip: the business used to be read
 * after the choice, and the right to it after that (B-102).
 */
export async function readManagerBusinessRows(admin: SupabaseClient, userId: string): Promise<ManagerBusinessRows> {
    const [current, roles] = await Promise.all([
        admin
            .from('user_current_business')
            .select(`biz_id,business:businesses!user_current_business_biz_id_fkey(${BUSINESS_COLUMNS})`)
            .eq('user_id', userId)
            .maybeSingle(),
        // Two foreign keys lead to roles, so the one to follow is named.
        admin
            .from('user_roles')
            .select(`biz_id,role:roles!user_roles_role_id_fkey(key),business:businesses!user_roles_biz_id_fkey(${BUSINESS_COLUMNS})`)
            .eq('user_id', userId)
            .not('biz_id', 'is', null),
    ]);
    return {
        current: { data: current.data as unknown as ManagerBusinessRows['current']['data'], error: current.error },
        roles: { data: roles.data as unknown as RoleRow[] | null, error: roles.error },
    };
}

/** By what right the cabinet of the business is open: the person manages it (its owner or a co-owner), or is a super admin who does not. */
export type ManagerAccess = 'owner' | 'super_admin';

export type ChosenBusiness = {
    bizId: string;
    business: ManagerBusinessContext | null;
    access: ManagerAccess;
    via: 'current_biz' | 'user_roles' | 'owner_id' | 'super_admin';
};

type Choice = {
    admin: SupabaseClient;
    userId: string;
    rows: ManagerBusinessRows;
    /** Asked only when the person does not manage the business: most requests are the owner's. */
    isSuperAdmin: () => Promise<boolean>;
    diagnostics: BizContextDiagnostics;
};

const withCity = (row: BusinessRow | null): ManagerBusinessContext | null => (row ? { ...row, city: null } : null);

function unavailable(message: string, error: { message: string }, userId: string): BizAccessError {
    logError('AuthBiz', message, { error: error.message, userId });
    return new BizAccessError('SERVICE_UNAVAILABLE', 'BUSINESS_CONTEXT_UNAVAILABLE');
}

/** The business the cabinet works with, or null when the person has none (docs/BIZ_CONTEXT_RESOLVER_ADR.md). */
export async function chooseManagerBusiness(choice: Choice): Promise<ChosenBusiness | null> {
    const { rows, userId } = choice;
    // A failed read is not "no choice": auto-selecting would silently switch the manager to another business (ARCH-06).
    if (rows.current.error) throw unavailable('Error loading current business', rows.current.error, userId);

    const savedBizId = rows.current.data?.biz_id;
    return savedBizId ? openSavedBusiness(choice, String(savedBizId)) : pickBusiness(choice);
}

/** The saved choice opens this business or nothing: it is never replaced by another one. */
async function openSavedBusiness({ admin, userId, rows, isSuperAdmin, diagnostics }: Choice, bizId: string): Promise<ChosenBusiness | null> {
    diagnostics.hasCurrentBizRecord = true;
    diagnostics.currentBizId = bizId;

    const business = rows.current.data?.business ?? null;
    const roles = (rows.roles.data ?? []).map((row) => ({ biz_id: String(row.biz_id), key: row.role?.key }));
    // The same rule as saving it (POST /api/me/current-business).
    if (business && managesBusiness(userId, business, roles)) {
        diagnostics.currentBizHasAllowedRole = true;
        return { bizId, business: withCity(business), access: 'owner', via: 'current_biz' };
    }

    // The roles name the co-owners. Without them nobody knows by what right the business is open, or whether the right is gone.
    if (rows.roles.error) throw unavailable('Error loading user_roles', rows.roles.error, userId);

    diagnostics.checkedSuperAdmin = await isSuperAdmin();
    if (diagnostics.checkedSuperAdmin) {
        if (business) return { bizId, business: withCity(business), access: 'super_admin', via: 'super_admin' };
        logWarn('AuthBiz', 'Super admin current business not found in businesses table', { userId, currentBizId: bizId });
        return readBusinessOfSuperAdmin(admin, userId);
    }

    diagnostics.currentBizHasAllowedRole = false;
    logWarn('AuthBiz', 'Current business is not managed by the user, will not auto switch', {
        userId,
        currentBizId: bizId,
        reason: business ? 'none' : 'missing',
    });
    return null;
}

/** Nothing was chosen yet: the first business by the role owner, then the first by owner_id. */
async function pickBusiness({ admin, userId, rows, isSuperAdmin, diagnostics }: Choice): Promise<ChosenBusiness | null> {
    // Falling through to owner_id after a failed read could pick a different business.
    if (rows.roles.error) throw unavailable('Error loading user_roles', rows.roles.error, userId);
    const roles = rows.roles.data ?? [];
    const managed = roles
        .filter((row) => MANAGER_ROLE_KEYS.has(row.role?.key ?? ''))
        .sort((a, b) => String(a.biz_id).localeCompare(String(b.biz_id)));
    diagnostics.checkedUserRoles = true;
    diagnostics.userRolesCount = roles.length;
    diagnostics.eligibleRolesCount = managed.length;
    if (managed[0]) {
        return { bizId: String(managed[0].biz_id), business: withCity(managed[0].business), access: 'owner', via: 'user_roles' };
    }

    diagnostics.checkedOwnerId = true;
    logDebug('AuthBiz', 'No business found via user_roles, checking owner_id', { userId });
    const [owned, isSuper] = await Promise.all([
        admin
            .from('businesses')
            .select(BUSINESS_COLUMNS)
            .eq('owner_id', userId)
            .order('id', { ascending: true })
            .limit(1)
            .maybeSingle<BusinessRow>(),
        isSuperAdmin(),
    ]);
    if (owned.error) throw unavailable('Error loading owned businesses', owned.error, userId);
    diagnostics.checkedSuperAdmin = isSuper;
    diagnostics.ownedBusinessesCount = owned.data ? 1 : 0;
    if (owned.data) return { bizId: owned.data.id, business: withCity(owned.data), access: 'owner', via: 'owner_id' };
    return isSuper ? readBusinessOfSuperAdmin(admin, userId) : null;
}

/** A super admin who has chosen nothing gets the business with the slug kezek, where there is one. */
async function readBusinessOfSuperAdmin(admin: SupabaseClient, userId: string): Promise<ChosenBusiness | null> {
    const { data, error } = await admin.from('businesses').select(BUSINESS_COLUMNS).eq('slug', 'kezek').maybeSingle<BusinessRow>();
    if (error) throw unavailable('Error loading Kelchi business for super admin', error, userId);
    return data ? { bizId: data.id, business: withCity(data), access: 'super_admin', via: 'super_admin' } : null;
}
