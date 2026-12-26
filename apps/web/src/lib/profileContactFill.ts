import { logWarn } from '@/lib/log';
import type { DbTableClient } from '@/lib/supabaseTypes';

/** Nothing to call a person by: no name, or the e-mail address some sign-ins put in its place. */
function hasNoName(value: string | null | undefined): boolean {
    const name = value?.trim() ?? '';
    return !name || name.includes('@');
}

/**
 * The name and the phone a signed-in person has just typed into a form go into their profile where it has none, so that nobody is asked
 * twice. What the profile already says is never changed, and a failure here never fails the form.
 */
export async function fillEmptyProfileContacts(admin: DbTableClient, userId: string, typed: { fullName: string; phone: string }): Promise<void> {
    try {
        const { data: profile, error } = await admin.from('profiles').select('full_name,phone').eq('id', userId).maybeSingle();
        if (error) throw error;
        if (!profile) {
            // 23505: the row appeared meanwhile, and with it a profile that is not ours to change blindly.
            const { error: insertError } = await admin.from('profiles').insert({ id: userId, full_name: typed.fullName, phone: typed.phone });
            if (insertError && insertError.code !== '23505') throw insertError;
            return;
        }
        const missing: { full_name?: string; phone?: string } = {};
        if (hasNoName(profile.full_name)) missing.full_name = typed.fullName;
        if (!profile.phone?.trim()) missing.phone = typed.phone;
        if (!Object.keys(missing).length) return;
        const { error: updateError } = await admin.from('profiles').update(missing).eq('id', userId);
        if (updateError) throw updateError;
    } catch (error) {
        logWarn('ProfileContactFill', 'The contacts typed into a form did not reach the profile', error);
    }
}
