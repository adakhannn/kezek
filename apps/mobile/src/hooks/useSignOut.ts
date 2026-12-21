import { useState } from 'react';

import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { useAuth } from './useAuth';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { countPendingShiftOperations, signOutConfirmationText, signOutSafely } from '../lib/signOut';

/** Sign-out, the same from every screen: it asks first and names the shift changes not sent yet (MOB-02). */
export function useSignOut() {
    const { t } = useLanguage();
    const { user } = useAuth();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const [isSigningOut, setIsSigningOut] = useState(false);

    const signOut = async () => {
        const text = signOutConfirmationText(await countPendingShiftOperations(user?.id), t);
        const accepted = await confirm({
            title: text.title,
            message: text.message,
            confirmLabel: text.confirmLabel,
            cancelLabel: t('cabinet.ui.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;

        setIsSigningOut(true);
        try {
            await signOutSafely();
            showToast(t('cabinet.profile.signedOut'), 'success');
        } catch (error) {
            showToast(getErrorMessage(error, t('cabinet.profile.signOutError'), t), 'error');
        } finally {
            setIsSigningOut(false);
        }
    };

    return { isSigningOut, signOut };
}
