import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking } from 'react-native';

import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { logWarn } from '../lib/log';
import { canOfferPush, enablePushNotifications } from '../lib/pushNotifications';

/**
 * «Включить уведомления», wherever the person presses it: the phone asks for the permission, and a plain word follows when it did not work
 * out. `enable` answers whether this phone gets the notifications now.
 */
export function useEnablePush(userId: string | undefined): { enable: () => Promise<boolean>; busy: boolean } {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const [busy, setBusy] = useState(false);

    const enable = useCallback(async () => {
        if (!userId || busy) return false;
        setBusy(true);
        try {
            const result = await enablePushNotifications(userId);
            if (result === 'denied') {
                Alert.alert(t('push.denied.title'), t('push.denied.message'), [
                    { text: t('cabinet.ui.cancel'), style: 'cancel' },
                    { text: t('push.denied.openSettings'), onPress: () => { void Linking.openSettings(); } },
                ]);
            } else if (result === 'unsupported') {
                showToast(t('push.unsupported'), 'info');
            } else if (result === 'tokenUnavailable') {
                showToast(t('push.tokenUnavailable'), 'error');
            }
            return result === 'enabled';
        } catch (error) {
            logWarn('useEnablePush', 'Push could not be turned on', { message: error instanceof Error ? error.message : String(error) });
            showToast(t('push.error'), 'error');
            return false;
        } finally {
            setBusy(false);
        }
    }, [busy, showToast, t, userId]);

    return { enable, busy };
}

/** The same button as an offer: for whoever has no notifications on this phone, has not switched them off and can still say yes. */
export function usePushOffer(userId: string | undefined): { offered: boolean; accept: () => Promise<void>; busy: boolean } {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { enable, busy } = useEnablePush(userId);
    const [offered, setOffered] = useState(false);

    useEffect(() => {
        let active = true;
        if (!userId) return;
        void canOfferPush(userId).then((value) => { if (active) setOffered(value); });
        return () => { active = false; };
    }, [userId]);

    const accept = useCallback(async () => {
        if (!await enable()) return;
        setOffered(false);
        showToast(t('push.offer.done'), 'success');
    }, [enable, showToast, t]);

    return { offered, accept, busy };
}
