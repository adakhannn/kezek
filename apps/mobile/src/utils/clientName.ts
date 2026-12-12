import type { Translate } from '../i18n';

/*
 * Client card step 3 (STEP3_CONTRACT rule 7): account deletion and guest data deletion leave a fixed stored
 * name on the bookings («Удалённый пользователь» in older rows, «Anonymized» in some, «Удалённый клиент» after
 * the guest deletion). The app never shows that raw marker: it says «Удалённый клиент» in the user's language.
 * The markers below are stored data, not UI text (listed in scripts/i18n-untranslated-baseline.json).
 */
const DELETED_MARKERS = new Set([
    'удалённый пользователь',
    'удаленный пользователь',
    'удалённый клиент',
    'удаленный клиент',
    'anonymized',
    'anonymised',
    'deleted user',
    'deleted client',
]);

export function isDeletedClientName(name: string | null | undefined): boolean {
    if (typeof name !== 'string') return false;
    return DELETED_MARKERS.has(name.trim().replace(/\s+/g, ' ').toLowerCase());
}

/** The stored client name as the user should read it: the localized deleted label, the trimmed name, or null. */
export function localizedClientName(name: string | null | undefined, t: Translate): string | null {
    if (isDeletedClientName(name)) return t('clientCard.deletedClient');
    const trimmed = typeof name === 'string' ? name.trim() : '';
    return trimmed || null;
}
