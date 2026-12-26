import { Share } from 'react-native';

import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';

/** The share sheet with «Запишитесь онлайн в …» and the public booking link of a business. */
export function useShareBookingLink() {
    const { t } = useLanguage();
    const { showToast } = useToast();
    return async (url: string, bizName: string | null) => {
        try {
            await Share.share({ message: t('ops.home.bookingLink.shareText', { name: bizName ?? '', url }), url });
        } catch {
            showToast(t('ops.home.bookingLink.shareFailed'), 'error');
        }
    };
}
