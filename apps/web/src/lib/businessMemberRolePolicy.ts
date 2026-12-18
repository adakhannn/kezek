import type { SupabaseClient } from '@supabase/supabase-js';

import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { logError } from '@/lib/log';

/**
 * Role hierarchy for business membership mutations (grant / revoke / invite / demote).
 *
 * - super_admin (global) may manage every business role, including `owner`.
 * - owner may manage admin, staff and client, but not `owner`.
 * - admin may manage staff and client only.
 *
 * A member who holds `owner` can be changed only by a super admin; a member who
 * holds `admin` can be changed only by an owner or a super admin.
 * `admin` is only removed: no new ones are given (businessMemberRoleKeys.ts). `manager` is not a role any more
 * (20261231330100): a request that names it is refused as an unknown role.
 */
export const BUSINESS_MEMBER_ROLE_KEYS = ['owner', 'admin', 'staff', 'client'] as const;

export type BusinessMemberRoleKey = (typeof BUSINESS_MEMBER_ROLE_KEYS)[number];

export type BusinessMemberActorLevel = 'super_admin' | 'owner' | 'admin';

const ASSIGNABLE_BY: Record<BusinessMemberActorLevel, ReadonlySet<BusinessMemberRoleKey>> = {
    super_admin: new Set(BUSINESS_MEMBER_ROLE_KEYS),
    owner: new Set<BusinessMemberRoleKey>(['admin', 'staff', 'client']),
    admin: new Set<BusinessMemberRoleKey>(['staff', 'client']),
};

export function parseBusinessMemberRoleKey(value: unknown): BusinessMemberRoleKey | null {
    if (typeof value !== 'string') return null;
    return (BUSINESS_MEMBER_ROLE_KEYS as readonly string[]).includes(value)
        ? (value as BusinessMemberRoleKey)
        : null;
}

/** Whether `actor` stands above `role`. A grant also needs isGrantableBusinessRole. */
export function canAssignBusinessRole(
    actor: BusinessMemberActorLevel,
    role: BusinessMemberRoleKey,
): boolean {
    return ASSIGNABLE_BY[actor].has(role);
}

/** Whether `actor` may remove or reduce roles of a member who currently holds `targetRoleKeys`. */
export function canChangeBusinessMember(
    actor: BusinessMemberActorLevel,
    targetRoleKeys: readonly string[],
): boolean {
    if (actor === 'super_admin') return true;
    if (targetRoleKeys.includes('owner')) return false;
    if (targetRoleKeys.includes('admin')) return actor === 'owner';
    return true;
}

/** Result of the caller lookup: `lookup_failed` means a role RPC errored, so access is unknown (503, not 403). */
export type BusinessMemberActorResult =
    | { ok: true; actor: BusinessMemberActorLevel | null }
    | { ok: false; reason: 'lookup_failed' };

/**
 * Resolves the caller's level for the business using the caller's own session
 * (RLS client). `actor: null` means the caller may not manage members at all;
 * a failed role lookup is reported separately and never reads as "not allowed".
 */
export async function resolveBusinessMemberActor(
    userClient: SupabaseClient,
    bizId: string,
    userId: string,
): Promise<BusinessMemberActorResult> {
    const superCheck = await checkCurrentUserIsSuperAdmin(userClient, userId);
    if (superCheck.error) {
        logError('BusinessMemberRolePolicy', 'Super admin check failed', { bizId });
        return { ok: false, reason: 'lookup_failed' };
    }
    if (superCheck.isSuperAdmin) return { ok: true, actor: 'super_admin' };

    for (const level of ['owner', 'admin'] as const) {
        try {
            const { data, error } = await userClient.rpc('has_role', { p_role_key: level, p_biz_id: bizId });
            if (error) {
                logError('BusinessMemberRolePolicy', 'Business role check failed', { bizId, level, error });
                return { ok: false, reason: 'lookup_failed' };
            }
            if (data === true) return { ok: true, actor: level };
        } catch (error) {
            logError('BusinessMemberRolePolicy', 'Business role check threw', { bizId, level, error });
            return { ok: false, reason: 'lookup_failed' };
        }
    }

    return { ok: true, actor: null };
}

/** Loads the role keys a user currently holds in the business (service client). */
export async function loadBusinessMemberRoleKeys(
    serviceClient: SupabaseClient,
    bizId: string,
    userId: string,
): Promise<{ ok: true; keys: string[] } | { ok: false }> {
    const { data: rows, error } = await serviceClient
        .from('user_roles')
        .select('role_id')
        .eq('user_id', userId)
        .eq('biz_id', bizId);
    if (error) {
        logError('BusinessMemberRolePolicy', 'Failed to load member role ids', { bizId, userId, error });
        return { ok: false };
    }

    const roleIds = Array.from(
        new Set((rows ?? []).map((row: { role_id: unknown }) => String(row.role_id))),
    );
    if (roleIds.length === 0) return { ok: true, keys: [] };

    const { data: roles, error: rolesError } = await serviceClient
        .from('roles')
        .select('id,key')
        .in('id', roleIds);
    if (rolesError) {
        logError('BusinessMemberRolePolicy', 'Failed to load member role keys', { bizId, userId, error: rolesError });
        return { ok: false };
    }

    return { ok: true, keys: (roles ?? []).map((role: { key: unknown }) => String(role.key)) };
}
