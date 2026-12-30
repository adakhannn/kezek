/** The answer of viewer_account() about a client, who has no cabinets, and what `extra` changes in it. Every flag is there: without one the answer is not taken. */
export const viewerAnswer = (userId: string, extra: Record<string, unknown> = {}) => ({
    user_id: userId, super_admin: false, owner: false, staff_card: false, staff_role: false, administrator: false, full_name: 'Айгуль', telegram: false, audience: null, ...extra,
});
