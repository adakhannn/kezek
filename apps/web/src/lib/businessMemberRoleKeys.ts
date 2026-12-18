/**
 * Roles the platform panel gives to a member of a business. 'admin' is retired: it opens the money and every branch
 * of the business like the owner. The rows that exist still show and can be removed. The role 'manager' is gone
 * altogether (20261231330100): the database has no such role and refuses the key.
 * Client-safe: no server imports here (businessMemberRolePolicy.ts has them).
 */
export const GRANTABLE_BUSINESS_ROLE_KEYS = ['owner', 'staff', 'client'] as const;

export function isGrantableBusinessRole(role: string): boolean {
    return (GRANTABLE_BUSINESS_ROLE_KEYS as readonly string[]).includes(role);
}
